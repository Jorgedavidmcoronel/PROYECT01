import struct, datetime
def leer(path, max_rows=None):
    b = open(path, 'rb').read()
    n = struct.unpack('<I', b[4:8])[0]; hl, rl = struct.unpack('<HH', b[8:12])
    campos = []; p = 32
    while p < hl and b[p] != 0x0D:
        nm = b[p:p+11].split(b'\0')[0].decode('cp1252').lower(); t = chr(b[p+11])
        off = struct.unpack('<I', b[p+12:p+16])[0]; ln = b[p+16]; dec = b[p+17]
        campos.append((nm, t, off, ln, dec)); p += 32
    # recompute offsets if zero (dBase III)
    if all(c[2] == 0 for c in campos):
        o = 1; nc = []
        for nm,t,_,ln,dec in campos: nc.append((nm,t,o,ln,dec)); o += ln
        campos = nc
    filas = []
    for i in range(n):
        r = b[hl+i*rl: hl+(i+1)*rl]
        if not r or r[0:1] == b'*': continue
        d = {}
        for nm,t,off,ln,dec in campos:
            v = r[off:off+ln]
            try:
                if t in 'CV': d[nm] = v.decode('cp1252').rstrip('\x00 ').strip()
                elif t in 'NF':
                    s = v.decode('ascii','ignore').strip(); d[nm] = float(s) if s and s not in ('.','-') else 0.0
                elif t == 'D':
                    s = v.decode('ascii','ignore').strip(); d[nm] = f"{s[:4]}-{s[4:6]}-{s[6:8]}" if len(s)==8 and s.isdigit() and s!='00000000' else ''
                elif t == 'T':
                    jd, ms = struct.unpack('<ii', v)
                    d[nm] = (datetime.date.fromordinal(jd-1721425).isoformat() if jd>0 else '')
                elif t == 'L': d[nm] = v in (b'T',b't',b'Y',b'y')
                elif t == 'I': d[nm] = struct.unpack('<i', v)[0]
                elif t == 'Y': d[nm] = struct.unpack('<q', v)[0]/10000
                elif t == 'B': d[nm] = struct.unpack('<d', v)[0]
                else: d[nm] = None
            except Exception: d[nm] = None
        filas.append(d)
        if max_rows and len(filas) >= max_rows: break
    return [c[0] for c in campos], filas
