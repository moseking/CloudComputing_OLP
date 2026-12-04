"""SMTP adapter; tokens are never returned by the production API or logged."""
from email.message import EmailMessage
import logging
import smtplib
import ssl
from . import feature_core as f
from .core import fail

def configured():return bool(f.setting('smtp_host'))

def send(recipient,subject,text):
    host=f.setting('smtp_host');port=int(f.setting('smtp_port',587));mode=f.setting('smtp_security','starttls')
    if not host:fail(503,'email_not_configured','Dịch vụ email chưa được cấu hình.')
    if mode not in ('starttls','ssl','none') or (mode=='none' and host not in ('127.0.0.1','localhost')):
        fail(503,'email_not_configured','Cấu hình email chưa an toàn.')
    mail=EmailMessage();mail['From']=f.setting('smtp_from','OELP <noreply@oelp.local>');mail['To']=recipient;mail['Subject']=subject;mail.set_content(text)
    try:
        cls=smtplib.SMTP_SSL if mode=='ssl' else smtplib.SMTP
        with cls(host,port,timeout=5,**({'context':ssl.create_default_context()} if mode=='ssl' else {})) as connection:
            if mode=='starttls':connection.starttls(context=ssl.create_default_context())
            username=f.setting('smtp_username')
            if username:connection.login(username,f.setting('smtp_password',''))
            connection.send_message(mail)
    except (OSError,smtplib.SMTPException):
        # Generic, no address, reset URL, SMTP server response or credentials.
        logging.getLogger('user-service').warning('Email delivery failed')
        return False
    return True
