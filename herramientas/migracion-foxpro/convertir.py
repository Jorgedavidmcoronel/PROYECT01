import os, sys, json, collections, unicodedata, re, datetime
sys.path.insert(0, os.path.dirname(__file__))
from dbf import leer

def nk(k):
    return ''.join(c for c in unicodedata.normalize('NFD', k) if unicodedata.category(c) != 'Mn')

SET = {101: 'AUTOFACTURA', 103: 'BOLETA_VENTA', 104: 'BOLETA_RESIMPLE', 107: 'DESPACHO', 109: 'FACTURA', 110: 'NOTA_CREDITO', 111: 'NOTA_DEBITO', 112: 'TICKET'}
HOY = datetime.date.today().isoformat()

def dv(ruc):
    s = ''.join(ch if ch.isdigit() else str(ord(ch)) for ch in ruc.upper() if ch.isalnum())
    if not s:
        return None
    k, t = 2, 0
    for c in reversed(s):
        t += int(c) * k
        k = 2 if k >= 11 else k + 1
    r = t % 11
    return 11 - r if r > 1 else 0

def sep_ruc(txt):
    t = (txt or '').strip().replace('.', '').replace(' ', '').upper()
    if not t or t.startswith('<'):
        return '', None, '15'
    if '-' in t:
        r, d = t.split('-', 1)
        r = re.sub(r'[^0-9A-Z]', '', r)
        return r, (int(d) if d.isdigit() else dv(r)), '11'
    r = re.sub(r'[^0-9A-Z]', '', t)
    return r, None, '12'

def conv_cta(c, segs):
    c = str(c or '').strip()
    if not c or not c.isdigit():
        return c
    out = []
    i = 0
    for L in segs:
        if i >= len(c):
            break
        out.append(c[i:i + L])
        i += L
    if i < len(c):
        out.append(c[i:])
    return '.'.join(out)

def r0(x):
    return int(round(x or 0))

def limpio(v):
    v = (v or '').strip()
    return '' if v.startswith('<') else v

def convertir(d, clave):
    def tab(t):
        p = [os.path.join(d, x) for x in os.listdir(d) if x.lower() == t + '.dbf']
        if not p:
            return []
        try:
            _, r = leer(p[0])
        except Exception:
            return []
        return [{nk(k): v for k, v in x.items()} for x in r]

    e = tab('empresa')[0]
    plan = {c['cuenta']: c for c in tab('cuentas')}
    cache = {}
    def C(c, prof=0):
        c = str(c or '').strip()
        if not c:
            return ''
        if c in cache:
            return cache[c]
        padre = (plan.get(c) or {}).get('integrador') or ''
        if padre and padre != c and prof < 15:
            pd = C(padre, prof + 1)
            res = pd + '.' + (c[len(padre):] if c.startswith(padre) and len(c) > len(padre) else c)
        else:
            res = c
        cache[c] = res
        return res
    eid = 'leg-' + re.sub(r'[^a-z0-9]+', '-', nk(clave).lower()).strip('-')
    ruc, dve, _ = sep_ruc(e.get('ruc'))
    titular = (e.get('empresa') or '').strip()
    fant = (e.get('razon') or '').strip()
    personas = {p['persona']: p for p in tab('personas')}
    prov = {p['proveedor']: p['persona'] for p in tab('proveedo')}
    cli = {p['cliente']: p['persona'] for p in tab('clientes')}
    tc = {t['idcomproba']: t for t in tab('tipocomp')}
    condvta = {c['condicion']: c for c in tab('condvta')}
    conceptos_leg = {c['idconcepto']: c for c in tab('conceptocontables')}
    fac = tab('factura')
    mov = tab('cn_movimiento')
    saldos = collections.defaultdict(float)
    for s in tab('saldoscp') + tab('saldoscc'):
        saldos[s.get('comprobant')] += s.get('saldo') or 0
    movs = collections.defaultdict(list)
    for m in mov:
        movs[m['numero']].append(m)
    usados_p = set()
    usados_c = set()
    comps = []
    asientos = []
    avisos = collections.Counter()
    roles = collections.defaultdict(collections.Counter)

    for f in fac:
        if f.get('anulado'):
            avisos['anulados omitidos'] += 1
            continue
        t = tc.get(f.get('idcomproba'), {})
        ts = (t.get('tiposet') or '').upper()
        es_compra = bool(f.get('proveedor')) or ts in ('C', 'E')
        op = 'compra' if es_compra else 'venta'
        cs = int(t.get('codigoset') or 0)
        nombre_t = (t.get('nombre') or '').upper()
        tipo = SET.get(cs) or ('NOTA_CREDITO' if ('CREDITO' in nombre_t or 'DEVOLUCION' in nombre_t) else 'FACTURA')
        if cs and cs not in SET:
            avisos['codigo SET %s (%s) mapeado a %s' % (cs, nombre_t, tipo)] += 1
        pid = prov.get(f.get('proveedor')) if es_compra else cli.get(f.get('cliente'))
        per = personas.get(pid or '', {})
        pruc, pdv, tid = sep_ruc(per.get('ruc') or per.get('documento'))
        razon = ' '.join(x for x in [(per.get('apellidos') or '').strip(), (per.get('nombres') or '').strip()] if x).upper() or 'SIN NOMBRE'
        if pid:
            usados_p.add((pid, op))
        if es_compra:
            estab, punto, nro = f.get('sucurprov') or '001', f.get('cajaprov') or '001', f.get('facturapro') or ''
        else:
            estab, punto, nro = f.get('cliecaja') or '001', f.get('cliesucur') or '001', f.get('factura') or ''
        nro = re.sub(r'\D', '', nro)
        numero = '%s-%s-%s' % (re.sub(r'\D', '', estab).zfill(3)[-3:], re.sub(r'\D', '', punto).zfill(3)[-3:], nro.zfill(7)[-7:])
        g10, i10, g5, i5, ex = r0(f.get('gravado')), r0(f.get('iva')), r0(f.get('gravado5')), r0(f.get('iva5')), r0(f.get('exento'))
        total = g10 + i10 + g5 + i5 + ex
        if abs(total - r0(f.get('total'))) > 2:
            avisos['total recalculado (difiere del original)'] += 1
        desc_cond = (condvta.get(f.get('condicion'), {}).get('descripcio', '') or '').upper()
        cond = 'CONTADO' if (desc_cond.startswith('CONTADO') or f.get('condicion') in ('1', '01')) else 'CREDITO'
        cid = 'leg-%s' % f['idfactura']
        lineas = []
        cuenta_base = ''
        for m in movs.get(f['numero'], []):
            cta = C(m['cuenta'])
            debe = r0(m.get('debe'))
            haber = r0(m.get('haber'))
            if not (debe or haber):
                continue
            lineas.append({'cuenta': cta, 'debe': debe, 'haber': haber, 'detalle': '', 'centro': ''})
            pc = int(m.get('porcen_iva') or 0)
            if m.get('iva'):
                roles[('ivaCredito' if es_compra else 'ivaDebito') + ('5' if pc == 5 else '10')][cta] += 1
            elif m.get('gravada') or (es_compra and debe) or (not es_compra and haber):
                if es_compra and debe:
                    roles['compras'][cta] += 1
                    cuenta_base = cuenta_base or cta
                elif not es_compra and haber:
                    roles['ventas' + ('5' if pc == 5 else ('10' if m.get('gravada') else 'Exentas'))][cta] += 1
                    cuenta_base = cuenta_base or cta
                elif cond == 'CONTADO':
                    roles['caja'][cta] += 1
                else:
                    roles['proveedores' if es_compra else 'clientes'][cta] += 1
            else:
                if cond == 'CONTADO':
                    roles['caja'][cta] += 1
                else:
                    roles['proveedores' if es_compra else 'clientes'][cta] += 1
        saldo = min(r0(saldos.get(f['numero'], 0)) if cond == 'CREDITO' else 0, total)
        conc = conceptos_leg.get(f.get('idconcepto'))
        if conc:
            usados_c.add(f.get('idconcepto'))
        fecha = f.get('fecha') or ''
        comp = {
            'id': cid, 'tipoOperacion': op, 'tipoComprobante': tipo, 'codigoSet': str(cs or ''), 'condicion': cond,
            'fecha': fecha, 'periodo': fecha[:7], 'vencimiento': fecha if cond == 'CREDITO' else '',
            'moneda': 'PYG', 'cotizacion': 1, 'montosME': None,
            'tipoIdentificacion': tid, 'ruc': pruc, 'dv': pdv, 'razonSocial': razon,
            'timbrado': re.sub(r'\D', '', f.get('orden') or '')[:8], 'numeroComprobante': numero,
            'comprobanteAsociado': '', 'timbradoAsociado': '',
            'monto10': g10 + i10, 'monto5': g5 + i5, 'exenta': ex, 'gravada10': g10, 'iva10': i10, 'gravada5': g5, 'iva5': i5, 'total': total,
            'imputaIVA': True, 'imputaIRE': False, 'imputaIRP': (f.get('irp') or 0) >= 1, 'noImputa': False,
            'conceptoId': ('leg-con-%s' % f['idconcepto']) if conc else '',
            'cuenta': cuenta_base or (C(conc.get('cuenta')) if conc else ''),
            'observacion': (f.get('concepto') or '')[:250],
            'estado': 'PENDIENTE' if saldo > 0 else 'PAGADO', 'saldo': saldo,
            'pagado': (total - saldo) if cond == 'CREDITO' else 0,
            'legado': f['numero'],
        }
        if lineas:
            aid = 'leg-as-%s' % f['idfactura']
            asientos.append({
                'id': aid, 'fecha': fecha, 'periodo': fecha[:7],
                'descripcion': (f.get('concepto') or ('%s %s' % (op, numero)))[:200],
                'origen': 'comprobante', 'origenId': cid, 'lineas': lineas,
                'cuentasUsadas': sorted({l['cuenta'] for l in lineas}),
                'totalDebe': sum(l['debe'] for l in lineas), 'totalHaber': sum(l['haber'] for l in lineas),
            })
            comp['asientoId'] = aid
        comps.append(comp)

    asientos.sort(key=lambda a: (a['fecha'], a['id']))
    cont = collections.Counter()
    for a in asientos:
        y = a['periodo'][:4]
        cont[y] += 1
        a['numero'] = cont[y]

    pers = {}
    for pid, op in usados_p:
        p = personas.get(pid)
        if not p:
            continue
        r, dvp, tid = sep_ruc(p.get('ruc') or p.get('documento'))
        key = 'leg-per-' + pid
        tipo = 'proveedor' if op == 'compra' else 'cliente'
        if key in pers:
            if pers[key]['tipo'] != tipo:
                pers[key]['tipo'] = 'ambos'
            continue
        pers[key] = {'id': key, 'ruc': r, 'dv': dvp, 'tipoIdentificacion': tid,
                     'razonSocial': ' '.join(x for x in [(p.get('apellidos') or '').strip(), (p.get('nombres') or '').strip()] if x).upper(),
                     'tipo': tipo, 'telefono': limpio(p.get('telefono')), 'email': '', 'ciudad': limpio(p.get('ciudad')),
                     'direccion': limpio(p.get('direccion')), 'activo': True}

    ctas = []
    for c in tab('cuentas'):
        cod = C(c['cuenta'])
        if not cod:
            continue
        ctas.append({'id': cod.replace('.', '_'), 'cuenta': cod, 'descripcion': (c.get('descripcio') or c.get('descripci') or '').strip(), 'asentable': bool(c.get('asentable')), 'naturaleza': None})
    codigos = {c['cuenta'] for c in ctas}
    for c in ctas:
        if not c['asentable'] and not any(x.startswith(c['cuenta'] + '.') for x in codigos):
            c['asentable'] = True

    conceptos = []
    for idc in usados_c:
        c = conceptos_leg[idc]
        operacion = 'ambos' if (c.get('conceptocompra') and c.get('conceptoventa')) else ('venta' if c.get('conceptoventa') else 'compra')
        conceptos.append({'id': 'leg-con-%s' % idc, 'nombre': (c.get('descripcio') or c.get('descripcion') or ('Concepto %s' % idc)).strip(), 'operacion': operacion,
                          'cuenta': C(c.get('cuenta')), 'imputaIVA': True, 'imputaIRE': False, 'imputaIRP': False, 'activo': True})

    tims = []
    for t in tab('timbrado'):
        if not t.get('timb_nro'):
            continue
        tims.append({'id': 'leg-tim-' + t['timb_cod'], 'numero': re.sub(r'\D', '', t['timb_nro'])[:8], 'tipo': 'propio',
                     'establecimiento': (t.get('timb_nrolo') or '001').zfill(3), 'puntoExpedicion': (t.get('timb_ptovt') or '001').zfill(3),
                     'vigenciaDesde': t.get('timb_fece') or '', 'vigenciaHasta': t.get('timb_fecv') or '', 'tipoComprobante': 'FACTURA',
                     'ruc': '', 'activo': (t.get('timb_fecv') or '') >= HOY})

    cuentas_param = {k: v.most_common(1)[0][0] for k, v in roles.items() if v}
    usa_irp = any(c['imputaIRP'] for c in comps)
    rc = sep_ruc(e.get('ruccontado'))
    rr = sep_ruc(e.get('rucreslega'))
    empresa = {
        'id': eid, 'nombre': titular or fant, 'razonSocial': (titular or fant).upper(), 'ruc': ruc, 'dv': dve,
        'actividad': fant, 'domicilio': limpio(e.get('domicilio')), 'localidad': limpio(e.get('localidad')), 'telefono': limpio(e.get('telefono')),
        'inicioEjercicio': '01', 'regimenIRE': 'GENERAL', 'contribuyenteIVA': True, 'contribuyenteIRP': usa_irp,
        'contador': limpio(e.get('contador')), 'rucContador': rc[0], 'dvContador': rc[1],
        'representante': limpio(e.get('represlega')), 'rucRepresentante': rr[0], 'dvRepresentante': rr[1],
        'activo': True, 'origenLegado': clave,
        'parametros': {'cuentas': cuentas_param, 'prefijos': {'activo': '1', 'pasivo': '2', 'patrimonio': '3', 'ingresos': '4,7,8', 'egresos': '5,10,11,13,14,15,17,19'}, 'auditoria': True, 'asientoAutomatico': True},
    }
    col = {'personas': list(pers.values()), 'timbrados': tims, 'comprobantes': comps, 'cuentas': ctas, 'asientos': asientos, 'conceptos': conceptos}
    return empresa, col, avisos

if __name__ == '__main__':
    base, salida = sys.argv[1], sys.argv[2]
    os.makedirs(salida, exist_ok=True)
    claves = sorted(x for x in os.listdir(base) if os.path.isfile(os.path.join(base, x, 'empresa.dbf')) and os.path.isfile(os.path.join(base, x, 'factura.dbf')))
    if len(sys.argv) > 3:
        claves = [c for c in claves if c in sys.argv[3].split(',')]
    total = 0
    for c in claves:
        emp, col, av = convertir(os.path.join(base, c), c)
        if not col['comprobantes']:
            continue
        n = {k: len(v) for k, v in col.items()}
        docs = sum(n.values()) + 1
        total += docs
        out = {'app': 'Contable PY', 'version': '1.0.0', 'fecha': datetime.datetime.now().isoformat(), 'origen': 'Migracion Visual FoxPro (MILANO RES 90)', 'empresas': [{'empresa': emp, 'colecciones': col}]}
        fn = os.path.join(salida, emp['id'] + '.json')
        with open(fn, 'w', encoding='utf-8') as fh:
            json.dump(out, fh, ensure_ascii=False)
        print(emp['id'], '|', emp['nombre'], '|', emp['ruc'], '-', emp['dv'], '|', n, '| docs', docs, '| KB', os.path.getsize(fn) // 1024)
        print('   cuentas param:', emp['parametros']['cuentas'])
        for k, v in av.items():
            print('   aviso:', k, v)
    print('TOTAL docs', total)
