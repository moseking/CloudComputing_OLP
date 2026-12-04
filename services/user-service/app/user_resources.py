from io import BytesIO
from uuid import UUID,uuid4
import warnings
from fastapi import APIRouter,Request,Query
from fastapi.responses import Response
from PIL import Image,ImageOps,UnidentifiedImageError
from .core import Actor,fail
from . import feature_core as f

router=APIRouter(prefix='/api/users')
MAX_UPLOAD=2*1024*1024

def validated_image(data,mime):
    signatures={'image/png':data.startswith(b'\x89PNG\r\n\x1a\n'),'image/jpeg':data.startswith(b'\xff\xd8\xff'),
       'image/webp':data.startswith(b'RIFF') and data[8:12]==b'WEBP'}
    if len(data)>MAX_UPLOAD:fail(413,'avatar_too_large','Ảnh tối đa 2 MB.')
    if mime not in signatures or not signatures[mime]:fail(415,'invalid_avatar','Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP hợp lệ.')
    try:
        with warnings.catch_warnings():
            warnings.simplefilter('error',Image.DecompressionBombWarning)
            with Image.open(BytesIO(data),formats=['JPEG','PNG','WEBP']) as check:
                if check.width*check.height>16000000:fail(413,'avatar_too_large','Kích thước ảnh quá lớn.')
                expected={'JPEG':'image/jpeg','PNG':'image/png','WEBP':'image/webp'}
                if expected.get(check.format)!=mime:fail(415,'invalid_avatar','Định dạng ảnh không hợp lệ.')
                check.verify()
            with Image.open(BytesIO(data),formats=['JPEG','PNG','WEBP']) as source:
                image=ImageOps.exif_transpose(source).convert('RGB');image.thumbnail((512,512))
                output=BytesIO();image.save(output,format='WEBP',quality=85)
    except (UnidentifiedImageError,OSError,ValueError,Image.DecompressionBombError,Image.DecompressionBombWarning):
        fail(415,'invalid_avatar','Chỉ chấp nhận ảnh JPEG, PNG hoặc WebP hợp lệ.')
    return output.getvalue(),'image/webp'

@router.post('/me/avatar')
async def upload_avatar(request:Request,actor:Actor):
    raw=bytearray()
    async for chunk in request.stream():
        raw.extend(chunk)
        if len(raw)>MAX_UPLOAD:fail(413,'avatar_too_large','Ảnh tối đa 2 MB.')
    content,mime=validated_image(bytes(raw),request.headers.get('content-type','').split(';')[0])
    identity=uuid4()
    with f.connect() as db:
        f.rate_limit(db,'avatar:'+str(actor['id']),10,60)
        db.execute('''INSERT INTO user_avatars(user_id,id,content,content_type,updated_at) VALUES (%s,%s,%s,%s,%s)
          ON CONFLICT(user_id) DO UPDATE SET id=EXCLUDED.id,content=EXCLUDED.content,content_type=EXCLUDED.content_type,updated_at=EXCLUDED.updated_at''',(actor['id'],identity,content,mime,f.now()))
        f.notify(db,actor['id'],'avatar_updated','Ảnh đại diện đã cập nhật','Ảnh đại diện mới đã được lưu.')
    return {'avatar_url':f'/api/users/avatars/{identity}'}

@router.delete('/me/avatar')
def remove_avatar(actor:Actor):
    with f.connect() as db:
        row=db.execute('DELETE FROM user_avatars WHERE user_id=%s RETURNING id',(actor['id'],)).fetchone()
        if row:f.notify(db,actor['id'],'avatar_removed','Ảnh đại diện đã xóa','Tài khoản đang hiển thị chữ cái từ tên của bạn.')
    return {'avatar_url':None}

def image_response(row):
    if not row:fail(404,'avatar_not_found','Chưa có ảnh đại diện.')
    return Response(content=bytes(row['content']),media_type=row['content_type'],headers={'X-Content-Type-Options':'nosniff','Content-Disposition':f'inline; filename="{row["id"]}.webp"','Cache-Control':'no-store','Content-Security-Policy':"default-src 'none'; sandbox"})

@router.get('/me/avatar')
def own_avatar(actor:Actor):
    with f.connect() as db:row=db.execute('SELECT id,content,content_type FROM user_avatars WHERE user_id=%s',(actor['id'],)).fetchone()
    return image_response(row)

@router.get('/avatars/{avatar_id}')
def public_avatar(avatar_id:UUID):
    # Opaque image ID, not a user ID. Public avatar is also displayed on leaderboard.
    with f.connect() as db:row=db.execute('SELECT id,content,content_type FROM user_avatars WHERE id=%s',(avatar_id,)).fetchone()
    return image_response(row)

@router.get('/me/notifications')
def notifications(actor:Actor,limit:int=Query(20,ge=1,le=50),offset:int=Query(0,ge=0,le=10000)):
    with f.connect() as db:items=db.execute('''SELECT id,title,message,notification_type,is_read,created_at,read_at
     FROM user_notifications WHERE user_id=%s ORDER BY created_at DESC,id LIMIT %s OFFSET %s''',(actor['id'],limit,offset)).fetchall()
    return {'items':items,'limit':limit,'offset':offset}

@router.get('/me/notifications/unread-count')
def unread(actor:Actor):
    with f.connect() as db:row=db.execute('SELECT count(*) AS count FROM user_notifications WHERE user_id=%s AND NOT is_read',(actor['id'],)).fetchone()
    return row

@router.patch('/me/notifications/read-all')
def read_all(actor:Actor):
    with f.connect() as db:db.execute('UPDATE user_notifications SET is_read=true,read_at=%s WHERE user_id=%s AND NOT is_read',(f.now(),actor['id']))
    return {'updated':True}

@router.patch('/me/notifications/{notification_id}/read')
def read_notification(notification_id:UUID,actor:Actor):
    with f.connect() as db:
        row=db.execute('UPDATE user_notifications SET is_read=true,read_at=COALESCE(read_at,%s) WHERE user_id=%s AND id=%s RETURNING id',(f.now(),actor['id'],notification_id)).fetchone()
        if not row:fail(404,'notification_not_found','Không tìm thấy thông báo.')
    return {'updated':True}

@router.delete('/me/notifications/{notification_id}')
def delete_notification(notification_id:UUID,actor:Actor):
    with f.connect() as db:
        row=db.execute('DELETE FROM user_notifications WHERE user_id=%s AND id=%s RETURNING id',(actor['id'],notification_id)).fetchone()
        if not row:fail(404,'notification_not_found','Không tìm thấy thông báo.')
    return {'deleted':True}

@router.get('/me/subscription')
def subscription(actor:Actor):
    with f.connect() as db:row=db.execute('SELECT plan,status,started_at,expires_at,renews FROM user_subscriptions WHERE user_id=%s',(actor['id'],)).fetchone()
    row=row or {'plan':'FREE','status':'NOT_SUBSCRIBED','started_at':None,'expires_at':None,'renews':False}
    if row['status']=='ACTIVE' and row['expires_at'] and row['expires_at']<=f.now():row['status']='EXPIRED'
    return {'subscription':row,'upgrade_available':False,'pricing':None,'payment_integration':'pending'}
