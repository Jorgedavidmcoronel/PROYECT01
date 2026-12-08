# Migración desde el sistema Visual FoxPro (MILANO RES 90)

Convierte las tablas `.dbf` de cada empresa del sistema anterior al formato de respaldo JSON de Contable PY, que luego se importa desde **Configuración → Datos y respaldo → Restaurar respaldo**.

```powershell
python convertir.py "C:\ruta\MILANO RES 90" "C:\ruta\salida"
```

Genera un archivo `leg-<empresa>.json` por empresa. Qué se migra:

| Sistema viejo | Contable PY |
|---|---|
| `empresa.dbf` | Empresa (RUC, titular, contador, representante) y parámetros de cuentas deducidos de los asientos |
| `cuentas.dbf` | Plan de cuentas (jerarquía por cuenta integradora → códigos con puntos) |
| `factura.dbf` + `tipocomp.dbf` + `condvta.dbf` | Compras y ventas (sin anuladas), timbrado, número, montos, condición, imputación IRP |
| `personas.dbf` + `proveedo.dbf` + `clientes.dbf` | Clientes y proveedores usados en comprobantes |
| `cn_movimiento.dbf` | Asientos contables vinculados a cada comprobante |
| `saldoscp.dbf` / `saldoscc.dbf` | Saldo pendiente de comprobantes a crédito |
| `timbrado.dbf` | Timbrados propios |
| `conceptocontables.dbf` | Conceptos usados |

Los identificadores son fijos (`leg-…`), así que volver a importar un archivo sobrescribe sin duplicar.
