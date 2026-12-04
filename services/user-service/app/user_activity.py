from datetime import datetime,timedelta,time,timezone
from uuid import UUID,uuid4
from zoneinfo import ZoneInfo
from typing import Literal
from fastapi import APIRouter,Query,Path
from pydantic import Field
from .core import Actor,InputModel,fail
from . import feature_core as f

router=APIRouter(prefix='/api/users')
VN=ZoneInfo('Asia/Ho_Chi_Minh')
class RecentLesson(InputModel):
    lesson_id:int=Field(gt=0,le=9223372036854775807,strict=True)
    lesson_title:str=Field(min_length=1,max_length=200,pattern=r'.*\S.*')
    course_id:int|None=Field(default=None,gt=0,le=9223372036854775807,strict=True)
    course_title:str|None=Field(default=None,min_length=1,max_length=200)

@router.post('/me/recent-lessons')
def accessed(body:RecentLesson,actor:Actor):
    timestamp=f.now()
    with f.connect() as db:
        f.rate_limit(db,'recent:'+str(actor['id']),60,60)
        db.execute('''INSERT INTO user_recent_lessons(user_id,lesson_id,lesson_title,course_id,course_title,accessed_at,updated_at)
         VALUES (%s,%s,%s,%s,%s,%s,%s) ON CONFLICT(user_id,lesson_id) DO UPDATE
         SET lesson_title=EXCLUDED.lesson_title,course_id=EXCLUDED.course_id,course_title=EXCLUDED.course_title,accessed_at=EXCLUDED.accessed_at,updated_at=EXCLUDED.updated_at''',
         (actor['id'],body.lesson_id,body.lesson_title.strip(),body.course_id,body.course_title,timestamp,timestamp))
        db.execute('''DELETE FROM user_recent_lessons WHERE user_id=%s AND lesson_id NOT IN
          (SELECT lesson_id FROM user_recent_lessons WHERE user_id=%s ORDER BY accessed_at DESC,lesson_id LIMIT 100)''',(actor['id'],actor['id']))
    return {'recorded':True}

@router.get('/me/recent-lessons')
def recent(actor:Actor,limit:int=Query(10,ge=1,le=50),offset:int=Query(0,ge=0,le=10000)):
    with f.connect() as db:
        items=db.execute('''SELECT lesson_id,lesson_title,course_id,course_title,accessed_at FROM user_recent_lessons
          WHERE user_id=%s ORDER BY accessed_at DESC,lesson_id LIMIT %s OFFSET %s''',(actor['id'],limit,offset)).fetchall()
    return {'items':items,'limit':limit,'offset':offset}

@router.delete('/me/recent-lessons/{lesson_id}')
def remove_recent(actor:Actor,lesson_id:int=Path(ge=1,le=9223372036854775807)):
    with f.connect() as db:db.execute('DELETE FROM user_recent_lessons WHERE user_id=%s AND lesson_id=%s',(actor['id'],lesson_id))
    return {'deleted':True}

class StartSession(InputModel):
    lesson_id:int|None=Field(default=None,gt=0,le=9223372036854775807,strict=True)

class PublicPreference(InputModel):leaderboard_visible:bool

@router.get('/me/leaderboard-preference')
def get_preference(actor:Actor):
    with f.connect() as db:row=db.execute('SELECT leaderboard_visible FROM user_public_preferences WHERE user_id=%s',(actor['id'],)).fetchone()
    return row or {'leaderboard_visible':False}

@router.put('/me/leaderboard-preference')
def set_preference(body:PublicPreference,actor:Actor):
    with f.connect() as db:db.execute('INSERT INTO user_public_preferences(user_id,leaderboard_visible) VALUES (%s,%s) ON CONFLICT(user_id) DO UPDATE SET leaderboard_visible=EXCLUDED.leaderboard_visible',(actor['id'],body.leaderboard_visible))
    return {'leaderboard_visible':body.leaderboard_visible}

@router.post('/me/learning-sessions',status_code=201)
def start(body:StartSession,actor:Actor):
    timestamp=f.now();identity=uuid4()
    with f.connect() as db:
        db.execute('SELECT id FROM users WHERE id=%s FOR UPDATE',(actor['id'],))
        f.rate_limit(db,'learning-start:'+str(actor['id']),20,60)
        # Closing a superseded tab never awards its unobserved gap.
        db.execute('UPDATE user_learning_sessions SET ended_at=last_heartbeat_at WHERE user_id=%s AND ended_at IS NULL',(actor['id'],))
        db.execute('''INSERT INTO user_learning_sessions(id,user_id,lesson_id,started_at,last_heartbeat_at)
           VALUES (%s,%s,%s,%s,%s)''',(identity,actor['id'],body.lesson_id,timestamp,timestamp))
    return {'session_id':identity,'heartbeat_interval_seconds':15,'max_gap_seconds':60,'started_at':timestamp}

def split_interval(start,end):
    """Server UTC instants split into immutable Vietnam calendar dates."""
    result=[]
    while start<end:
        day=start.astimezone(VN).date()
        boundary=datetime.combine(day+timedelta(days=1),time.min,VN).astimezone(timezone.utc)
        until=min(end,boundary);seconds=max(0,int((until-start).total_seconds()))
        if seconds:result.append((day,seconds))
        start=until
    return result

def credit(identity,actor,end=False):
    timestamp=f.now();expired=False
    with f.connect() as db:
        db.execute('SELECT id FROM users WHERE id=%s FOR UPDATE',(actor['id'],))
        row=db.execute('SELECT * FROM user_learning_sessions WHERE id=%s AND user_id=%s FOR UPDATE',(identity,actor['id'])).fetchone()
        if not row:fail(404,'learning_session_not_found','Không tìm thấy phiên học.')
        if row['ended_at']:
            if end:return {'session_id':identity,'active_seconds':row['active_seconds'],'ended':True}
            fail(409,'learning_session_closed','Phiên học đã kết thúc.')
        delta=(timestamp-row['last_heartbeat_at']).total_seconds()
        if delta<10 and not end:fail(429,'heartbeat_too_fast','Nhịp ghi nhận quá nhanh.')
        if delta>120 or timestamp-row['started_at']>timedelta(hours=8):
            db.execute('UPDATE user_learning_sessions SET ended_at=last_heartbeat_at WHERE id=%s',(identity,));expired=True
        else:
            seconds=min(int(delta),60,28800-row['active_seconds']) if 0<=delta<=60 else 0
            credited=0
            for day,part in split_interval(timestamp-timedelta(seconds=seconds),timestamp):
                current=db.execute('''INSERT INTO user_activity_daily(user_id,activity_date,active_seconds) VALUES (%s,%s,%s)
                  ON CONFLICT(user_id,activity_date) DO UPDATE SET active_seconds=LEAST(86400,user_activity_daily.active_seconds+EXCLUDED.active_seconds)
                  RETURNING active_seconds''',(actor['id'],day,part)).fetchone()
                credited+=part  # Global user lock + one active session prevent overlapping credits.
            total=row['active_seconds']+credited
            db.execute('UPDATE user_learning_sessions SET last_heartbeat_at=%s,active_seconds=%s,ended_at=%s WHERE id=%s',(timestamp,total,timestamp if end else None,identity))
    if expired:fail(409,'learning_session_expired','Phiên học đã hết hạn. Hãy bắt đầu phiên mới.')
    return {'session_id':identity,'active_seconds':total,'ended':end}

@router.post('/me/learning-sessions/{session_id}/heartbeat')
def heartbeat(session_id:UUID,actor:Actor):return credit(session_id,actor)

@router.post('/me/learning-sessions/{session_id}/end')
def end(session_id:UUID,actor:Actor):return credit(session_id,actor,True)

def streaks(records,today):
    active=sorted({r['activity_date'] for r in records if r['active_seconds']>=300 and r['activity_date']<=today})
    longest=run=0;previous=None
    for day in active:
        run=run+1 if previous and day-previous==timedelta(days=1) else 1
        longest=max(longest,run);previous=day
    day=today if today in active else today-timedelta(days=1);current=0;days=set(active)
    while day in days:current+=1;day-=timedelta(days=1)
    return current,longest

@router.get('/me/learning-activity/daily')
def daily(actor:Actor,days:int=Query(7,ge=1,le=90)):
    today=f.now().astimezone(VN).date();first=today-timedelta(days=days-1)
    with f.connect() as db:rows=db.execute('SELECT activity_date,active_seconds FROM user_activity_daily WHERE user_id=%s AND activity_date BETWEEN %s AND %s',(actor['id'],first,today)).fetchall()
    values={r['activity_date']:r['active_seconds'] for r in rows}
    return {'timezone':'Asia/Ho_Chi_Minh','items':[{'date':first+timedelta(days=i),'active_seconds':values.get(first+timedelta(days=i),0)} for i in range(days)]}

@router.get('/me/learning-activity/summary')
def summary(actor:Actor):
    today=f.now().astimezone(VN).date();monday=today-timedelta(days=today.weekday())
    with f.connect() as db:rows=db.execute('SELECT activity_date,active_seconds FROM user_activity_daily WHERE user_id=%s AND activity_date<=%s ORDER BY activity_date',(actor['id'],today)).fetchall()
    current,longest=streaks(rows,today)
    return {'timezone':'Asia/Ho_Chi_Minh','today_seconds':sum(r['active_seconds'] for r in rows if r['activity_date']==today),
      'weekly_seconds':sum(r['active_seconds'] for r in rows if monday<=r['activity_date']<=today),'current_streak':current,'longest_streak':longest,'active_day_threshold_seconds':300,'measurement':'browser_activity_telemetry'}

@router.get('/leaderboard')
def leaderboard(actor:Actor,period:Literal['weekly','monthly','all-time']='weekly',limit:int=Query(10,ge=1,le=50),offset:int=Query(0,ge=0,le=10000)):
    today=f.now().astimezone(VN).date()
    first=today-timedelta(days=today.weekday()) if period=='weekly' else today.replace(day=1) if period=='monthly' else datetime(1970,1,1).date()
    with f.connect() as db:
        rows=db.execute('''WITH totals AS (SELECT d.user_id,sum(d.active_seconds)::bigint AS seconds FROM user_activity_daily d
          JOIN user_public_preferences consent ON consent.user_id=d.user_id AND consent.leaderboard_visible
          WHERE d.activity_date BETWEEN %s AND %s GROUP BY d.user_id HAVING sum(d.active_seconds)>0), ranked AS (
          SELECT user_id,seconds,dense_rank() OVER(ORDER BY seconds DESC) AS rank FROM totals)
          SELECT r.rank,p.display_name,r.seconds,a.id AS avatar_id FROM ranked r JOIN user_profiles p ON p.user_id=r.user_id
          JOIN user_public_preferences privacy ON privacy.user_id=r.user_id AND privacy.leaderboard_visible
          LEFT JOIN user_avatars a ON a.user_id=r.user_id ORDER BY r.seconds DESC,p.display_name,r.user_id LIMIT %s OFFSET %s''',(first,today,limit,offset)).fetchall()
    for row in rows:
        image=row.pop('avatar_id');row['avatar_url']=f'/api/users/avatars/{image}' if image else None
    return {'items':rows,'period':period,'limit':limit,'offset':offset,'timezone':'Asia/Ho_Chi_Minh','measurement':'browser_activity_telemetry'}
