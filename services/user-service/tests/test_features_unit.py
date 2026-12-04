from datetime import date,datetime,timedelta,timezone
from io import BytesIO
from uuid import uuid4
import pytest
from fastapi import HTTPException
from PIL import Image
from app.user_activity import streaks,split_interval
from app.user_resources import validated_image

TODAY=date(2026,12,3)
def record(day,seconds=300):return {'activity_date':day,'active_seconds':seconds}

@pytest.mark.parametrize('records,expected',[
 ([],(0,0)),([record(TODAY)],(1,1)),
 ([record(TODAY-timedelta(days=i)) for i in range(4)],(4,4)),
 ([record(TODAY-timedelta(days=2)),record(TODAY)],(1,1)),
 ([record(TODAY-timedelta(days=i)) for i in [1,2,3]],(3,3)),
 ([record(TODAY,299),record(TODAY-timedelta(days=1))],(1,1)),
 ([record(TODAY+timedelta(days=1))],(0,0)),
 ([record(TODAY-timedelta(days=i)) for i in [4,5,6]],(0,3)),
 ([record(TODAY-timedelta(days=i)) for i in [0,3,4,5]],(1,3)),
])
def test_streak_calendar_rules(records,expected):assert streaks(records,TODAY)==expected

def test_midnight_uses_vietnam_calendar_and_ignores_process_timezone(monkeypatch):
    start=datetime(2026,12,2,16,59,50,tzinfo=timezone.utc);end=start+timedelta(seconds=25)
    assert split_interval(start,end)==[(date(2026,12,2),10),(date(2026,12,3),15)]
    monkeypatch.setenv('TZ','America/New_York')
    assert split_interval(start,end)==[(date(2026,12,2),10),(date(2026,12,3),15)]

@pytest.mark.parametrize('format,mime',[('PNG','image/png'),('JPEG','image/jpeg'),('WEBP','image/webp')])
def test_image_is_decoded_and_reencoded_without_client_filename(format,mime):
    output=BytesIO();Image.new('RGB',(16,16),'orange').save(output,format=format)
    data,kind=validated_image(output.getvalue(),mime)
    assert kind=='image/webp' and data[:4]==b'RIFF' and data[8:12]==b'WEBP'

@pytest.mark.parametrize('value,mime',[(b'<svg/>','image/svg+xml'),(b'<html>','image/png'),(b'\x89PNG\r\n\x1a\nnot a valid image','image/png'),(b'MZ executable','image/jpeg')])
def test_invalid_mime_signature_and_image_payload_rejected(value,mime):
    with pytest.raises(HTTPException) as error:validated_image(value,mime)
    assert error.value.status_code==415

def test_avatar_size_limit_before_decoder():
    with pytest.raises(HTTPException) as error:validated_image(b'\xff\xd8\xff'+b'x'*(2*1024*1024),'image/jpeg')
    assert error.value.status_code==413


def test_csrf_origin_uses_origin_not_fastapi_root_path(monkeypatch):
    from starlette.requests import Request
    from app import feature_core as f
    monkeypatch.setattr(f,'setting',lambda name,default=None: 'http://localhost:8088' if name=='public_app_url' else default)
    scope={'type':'http','scheme':'http','server':('127.0.0.1',8088),'root_path':'/services/users','path':'/api/users/login','headers':[(b'host',b'127.0.0.1:8088'),(b'origin',b'http://127.0.0.1:8088')]}
    f.same_origin(Request(scope))
    scope['headers']=[(b'host',b'127.0.0.1:8088'),(b'origin',b'https://evil.example')]
    with pytest.raises(HTTPException) as error:f.same_origin(Request(scope))
    assert error.value.status_code==403
