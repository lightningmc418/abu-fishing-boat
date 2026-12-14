import struct, zlib, sys

def read_png(path):
    d = open(path,'rb').read(); pos=8; idat=b''
    while pos < len(d):
        ln = struct.unpack('>I', d[pos:pos+4])[0]; typ = d[pos+4:pos+8]; data = d[pos+8:pos+8+ln]
        if typ==b'IHDR': w,h,bd,ct = struct.unpack('>IIBB', data[:10])
        elif typ==b'IDAT': idat += data
        pos += 12+ln
    raw = zlib.decompress(idat); bpp = 4 if ct==6 else 3; stride=w*bpp
    out = bytearray(h*stride); prev=bytearray(stride); p=0
    for y in range(h):
        f=raw[p]; p+=1; line=bytearray(raw[p:p+stride]); p+=stride
        if f==1:
            for i in range(bpp,stride): line[i]=(line[i]+line[i-bpp])&255
        elif f==2:
            for i in range(stride): line[i]=(line[i]+prev[i])&255
        elif f==3:
            for i in range(stride):
                a=line[i-bpp] if i>=bpp else 0
                line[i]=(line[i]+((a+prev[i])>>1))&255
        elif f==4:
            for i in range(stride):
                a=line[i-bpp] if i>=bpp else 0; b=prev[i]; c=prev[i-bpp] if i>=bpp else 0
                pa=abs(b-c); pb=abs(a-c); pc=abs(a+b-2*c)
                pr=a if (pa<=pb and pa<=pc) else (b if pb<=pc else c)
                line[i]=(line[i]+pr)&255
        out[y*stride:(y+1)*stride]=line; prev=line
    return w,h,bpp,out

def write_png(path,w,h,bpp,px):
    ct = 6 if bpp==4 else 2
    raw=bytearray()
    for y in range(h):
        raw.append(0); raw += px[y*w*bpp:(y+1)*w*bpp]
    def chunk(t,d):
        return struct.pack('>I',len(d))+t+d+struct.pack('>I', zlib.crc32(t+d)&0xffffffff)
    open(path,'wb').write(b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',w,h,8,ct,0,0,0))+chunk(b'IDAT',zlib.compress(bytes(raw),6))+chunk(b'IEND',b''))

src, dst, cx, cy, r, scale = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]), int(sys.argv[6])
w,h,bpp,px = read_png(src)
cw = r*2
out = bytearray(cw*scale*cw*scale*bpp)
for y in range(cw*scale):
    sy = min(h-1, max(0, cy-r + y//scale))
    for x in range(cw*scale):
        sx = min(w-1, max(0, cx-r + x//scale))
        si = (sy*w+sx)*bpp
        di = (y*cw*scale+x)*bpp
        out[di:di+bpp] = px[si:si+bpp]
write_png(dst, cw*scale, cw*scale, bpp, out)
print('ok', dst)
