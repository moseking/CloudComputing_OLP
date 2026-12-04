"""User-only schema and cryptographic boundary tests; no production keys or database."""
from datetime import datetime, timedelta, timezone
from uuid import uuid4
import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives import serialization
from fastapi import HTTPException
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import ValidationError
from app.main import RegisterRequest, ProfileRequest
from app import core

def test_registration_normalizes_identity_without_trimming_password():
    body=RegisterRequest(email='  USER@Example.test  ',password=' spaces in password ',display_name='  Learner  ')
    assert body.email=='user@example.test' and body.display_name=='Learner'
    assert body.password.get_secret_value()==' spaces in password '

@pytest.mark.parametrize('change',[{'display_name':'  '},{'bio':'x'*501},{'self_assessed_level':'C2'}, {'email':'other@example.test'}, {'role':'admin'}, {'language_preferences':[{'language_code':'en','level':'INVALID'}]}, {'language_preferences':[{'language_code':'../../secret','level':'A1'}]}])
def test_profile_invalid_boundaries_rejected(change):
    with pytest.raises(ValidationError): ProfileRequest(**{'display_name':'Learner',**change})

def test_all_supported_cefr_levels_and_empty_preferences():
    for level in ['A1','A2','B1','B2','C1',None]:
        body=ProfileRequest(display_name='Learner',self_assessed_level=level,language_preferences=[])
        assert body.self_assessed_level==level

@pytest.fixture
def signed_claims(tmp_path,monkeypatch):
    private=rsa.generate_private_key(public_exponent=65537,key_size=2048)
    public=tmp_path/'isolated-public.pem'
    public.write_bytes(private.public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo))
    monkeypatch.setenv('JWT_PUBLIC_KEY_PATH',str(public))
    monkeypatch.setenv('JWT_ISSUER','oelp-users');monkeypatch.setenv('JWT_AUDIENCE','oelp')
    now=datetime.now(timezone.utc)
    return private,{'sub':str(uuid4()),'role':'learner','iat':now,'nbf':now,'exp':now+timedelta(minutes=2),'iss':'oelp-users','aud':'oelp'}

@pytest.mark.parametrize('change',[{'aud':'wrong'},{'iss':'wrong'},{'role':'owner'},{'sub':'not-a-uuid'},{'nbf':datetime.now(timezone.utc)+timedelta(hours=1)},{'exp':datetime.now(timezone.utc)-timedelta(seconds=1)}])
def test_signed_but_invalid_claims_rejected(signed_claims,change):
    private,claims=signed_claims
    token=jwt.encode({**claims,**change},private,algorithm='RS256')
    with pytest.raises(HTTPException) as error: core.current_user(HTTPAuthorizationCredentials(scheme='Bearer',credentials=token))
    assert error.value.status_code==401

def test_unsigned_and_symmetric_tokens_rejected(signed_claims):
    _,claims=signed_claims
    for token in [jwt.encode(claims,'',algorithm='none'),jwt.encode(claims,'isolated-test-secret-32-characters-only',algorithm='HS256')]:
        with pytest.raises(HTTPException) as error: core.current_user(HTTPAuthorizationCredentials(scheme='Bearer',credentials=token))
        assert error.value.status_code==401

def test_admin_guard_enforced_after_verified_identity():
    with pytest.raises(HTTPException) as error: core.admin_user({'id':uuid4(),'role':'learner'})
    assert error.value.status_code==403
    admin={'id':uuid4(),'role':'admin'};assert core.admin_user(admin)==admin
