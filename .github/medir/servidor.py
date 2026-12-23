import http.server,os,re,sys,socketserver
CERRAR=os.environ.get('CERRAR')=='1'; TROZO=int(os.environ.get('TROZO','65536'))
class H(http.server.SimpleHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    def log_message(self,*a): pass
    def do_GET(self):
        p=self.translate_path(self.path)
        if not os.path.isfile(p): self.send_error(404); return
        n=os.path.getsize(p); a,b,c=0,n-1,200; r=re.match(r'bytes=(\d+)-(\d*)',self.headers.get('Range',''))
        if r: a=int(r[1]); b=min(int(r[2]) if r[2] else n-1,n-1); c=206
        if a>=n: self.send_response(416); self.send_header('Content-Length','0'); self.end_headers(); return
        self.send_response(c); self.send_header('Content-Type',self.guess_type(p)); self.send_header('Accept-Ranges','bytes'); CERRAR and self.send_header('Connection','close'); self.send_header('Content-Length',str(b-a+1))
        if c==206: self.send_header('Content-Range',f'bytes {a}-{b}/{n}')
        self.end_headers(); s=0
        try:
            with open(p,'rb') as f:
                f.seek(a); k=b-a+1
                while k>0:
                    d=f.read(min(TROZO,k)); self.wfile.write(d); s+=len(d); k-=len(d)
        except OSError: self.close_connection=True
        if p.endswith('.mp4'): open(sys.argv[2],'a').write(f'{s}\n')
class S(socketserver.ThreadingMixIn,http.server.HTTPServer): daemon_threads=True
os.chdir(sys.argv[1]); S(('127.0.0.1',8099),H).serve_forever()
