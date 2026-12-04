"""Explicit local TEST/DEMO SMTP sink. No HTTP inbox and no outbound delivery.

Start: python -m app.demo_mail_sink --directory /tmp/oelp-user-test-mail
Emails contain one-time links: keep this directory private; never publish it.
"""
import argparse,json,os,socketserver
from pathlib import Path
from uuid import uuid4

class SMTP(socketserver.StreamRequestHandler):
    def handle(self):
        self.wfile.write(b'220 OELP local test sink\r\n');self.wfile.flush();recipient=''
        while line:=self.rfile.readline(10000):
            command=line.decode('ascii',errors='replace').strip();verb=command.split(' ',1)[0].upper()
            if verb in ('EHLO','HELO'):reply=b'250 OELP local sink\r\n'
            elif verb=='MAIL':reply=b'250 OK\r\n'
            elif verb=='RCPT':recipient=command[5:];reply=b'250 OK\r\n'
            elif verb=='DATA':
                self.wfile.write(b'354 End with dot\r\n');self.wfile.flush();content=bytearray()
                while part:=self.rfile.readline(10000):
                    if part==b'.\r\n':break
                    content.extend(part[1:] if part.startswith(b'..') else part)
                    if len(content)>100000:return
                target=self.server.directory/(str(uuid4())+'.eml')
                descriptor=os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
                with os.fdopen(descriptor,'wb') as stream:stream.write(content)
                reply=b'250 Stored locally\r\n'
            elif verb=='QUIT':self.wfile.write(b'221 Bye\r\n');return
            elif verb in ('RSET','NOOP'):reply=b'250 OK\r\n'
            else:reply=b'502 Not supported\r\n'
            self.wfile.write(reply);self.wfile.flush()

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--directory',required=True);parser.add_argument('--port',type=int,default=1025);args=parser.parse_args()
    directory=Path(args.directory);directory.mkdir(mode=0o700,parents=True,exist_ok=True)
    class Server(socketserver.ThreadingTCPServer):allow_reuse_address=True;daemon_threads=True
    with Server(('127.0.0.1',args.port),SMTP) as server:
        server.directory=directory;server.serve_forever()
