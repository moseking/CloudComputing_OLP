from datetime import timedelta
from uuid import UUID,uuid4
from fastapi import APIRouter,Request,Response
from fastapi.responses import JSONResponse
from .core import Actor,fail
from .security import issue_token
from . import feature_core as f

router=APIRouter(prefix='/api/users')

def create_session(user,request,response):
    timestamp=f.now();identity=uuid4();refresh=f.secret();csrf=f.secret()
    with f.connect() as db:
        f.rate_limit(db,'login:'+str(user['id']),30,300)
        # Keep bounded history, expire old sessions; never modify the users row.
        db.execute('UPDATE user_auth_sessions SET revoked_at=COALESCE(revoked_at,%s) WHERE user_id=%s AND expires_at<=%s',(timestamp,user['id'],timestamp))
        db.execute('''INSERT INTO user_auth_sessions(id,family_id,user_id,csrf_hash,user_agent,created_at,last_used_at,expires_at)
           VALUES (%s,%s,%s,%s,%s,%s,%s,%s)''',(identity,uuid4(),user['id'],f.digest(csrf),request.headers.get('user-agent','')[:200],timestamp,timestamp,timestamp+timedelta(days=30)))
        db.execute('INSERT INTO user_refresh_tokens(token_hash,session_id,created_at,expires_at) VALUES (%s,%s,%s,%s)',(f.digest(refresh),identity,timestamp,timestamp+timedelta(days=7)))
    f.set_cookies(response,request,refresh,csrf)
    return issue_token(user,session_id=identity)

def rejected(response=None):
    response=JSONResponse(status_code=401,content={'error':{'code':'invalid_refresh','message':'Phiên đăng nhập không còn hợp lệ.'}})
    f.clear_cookies(response);return response

@router.post('/refresh')
def refresh(request:Request,response:Response):
    csrf=f.csrf(request);raw=request.cookies.get(f.REFRESH_COOKIE,'')
    if not raw: return rejected()
    failure=False;timestamp=f.now();replacement=f.secret()
    with f.connect() as db:
        row=db.execute('''SELECT r.*,s.user_id,s.csrf_hash,s.revoked_at AS session_revoked,s.expires_at AS session_expires,u.role
          FROM user_refresh_tokens r JOIN user_auth_sessions s ON s.id=r.session_id JOIN users u ON u.id=s.user_id
          WHERE r.token_hash=%s FOR UPDATE OF r,s''',(f.digest(raw),)).fetchone()
        if not row or not __import__('hmac').compare_digest(row['csrf_hash'],f.digest(csrf)):
            failure=True
        elif row['used_at'] is not None:
            # Commit revocation before returning failure; raising inside the transaction would undo it.
            f.revoke_sessions(db,row['user_id'],row['session_id'])
            f.notify(db,row['user_id'],'session_reuse','Cảnh báo bảo mật','Phát hiện refresh token được sử dụng lại. Phiên liên quan đã bị thu hồi.')
            failure=True
        elif row['revoked_at'] or row['session_revoked'] or row['expires_at']<=timestamp or row['session_expires']<=timestamp:
            failure=True
        else:
            db.execute('UPDATE user_refresh_tokens SET used_at=%s WHERE token_hash=%s',(timestamp,f.digest(raw)))
            db.execute('INSERT INTO user_refresh_tokens(token_hash,session_id,created_at,expires_at) VALUES (%s,%s,%s,%s)',(f.digest(replacement),row['session_id'],timestamp,min(timestamp+timedelta(days=7),row['session_expires'])))
            db.execute('UPDATE user_auth_sessions SET last_used_at=%s WHERE id=%s',(timestamp,row['session_id']))
    if failure:return rejected()
    f.set_cookies(response,request,replacement,csrf)
    token,lifetime=issue_token({'id':row['user_id'],'role':row['role']},session_id=row['session_id'])
    return {'access_token':token,'token_type':'bearer','expires_in':lifetime}

@router.post('/logout')
def logout(request:Request,response:Response):
    csrf=f.csrf(request);raw=request.cookies.get(f.REFRESH_COOKIE,'')
    with f.connect() as db:
        row=db.execute('''SELECT s.id,s.user_id,s.csrf_hash FROM user_auth_sessions s JOIN user_refresh_tokens r ON r.session_id=s.id WHERE r.token_hash=%s''',(f.digest(raw),)).fetchone()
        if row and __import__('hmac').compare_digest(row['csrf_hash'],f.digest(csrf)):
            f.revoke_sessions(db,row['user_id'],row['id'])
    f.clear_cookies(response);return {'logged_out':True}

@router.get('/me/sessions')
def sessions(actor:Actor,limit:int=20,offset:int=0):
    if not 1<=limit<=50 or offset<0:fail(422,'validation_error','Giới hạn không hợp lệ.')
    with f.connect() as db:
        items=db.execute('''SELECT id,user_agent,created_at,last_used_at,expires_at,revoked_at FROM user_auth_sessions
           WHERE user_id=%s ORDER BY created_at DESC,id LIMIT %s OFFSET %s''',(actor['id'],limit,offset)).fetchall()
    for item in items:item['current']=str(item['id'])==str(actor.get('session_id'))
    return {'items':items,'limit':limit,'offset':offset}

@router.delete('/me/sessions/{session_id}')
def revoke(session_id:UUID,actor:Actor):
    with f.connect() as db:
        row=db.execute('SELECT id FROM user_auth_sessions WHERE id=%s AND user_id=%s',(session_id,actor['id'])).fetchone()
        if not row:fail(404,'session_not_found','Không tìm thấy phiên đăng nhập.')
        f.revoke_sessions(db,actor['id'],session_id)
        f.notify(db,actor['id'],'session_revoked','Phiên đã được thu hồi','Một phiên đăng nhập của bạn đã được thu hồi.')
    return {'revoked':True,'current':str(session_id)==str(actor.get('session_id'))}

@router.post('/me/sessions/revoke-all')
def revoke_all(actor:Actor):
    with f.connect() as db:
        f.revoke_sessions(db,actor['id']);f.notify(db,actor['id'],'session_revoked','Phiên đã được thu hồi','Tất cả phiên đăng nhập đã được thu hồi.')
    return {'revoked':True}
