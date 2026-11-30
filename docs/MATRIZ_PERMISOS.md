# Matriz de permisos

Leyenda: **Sí** permitido; **No** prohibido; **Cond.** permitido con condición de política, asignación o segregación.

| Operación | Administrador | Bodega | Vendedor | Supervisor | Restricción adicional |
|---|---:|---:|---:|---:|---|
| Configurar datos de empresa | Sí | No | No | No | Auditado; registro único. |
| Crear/desactivar usuario | Sí | No | No | No | No borra historial. |
| Asignar roles | Sí | No | No | No | Impide autoescalamiento desde DTO. |
| Revocar dispositivo | Sí | No | No | Cond. | Supervisor según política. |
| Gestionar productos/presentaciones | Sí | Cond. | No | Cond. | Bodega puede consultar; cambios según política. |
| Cambiar precios | Sí | No | No | Cond. | Versionado obligatorio. |
| Aprobar descuento | Sí | No | No | Cond. | Nunca el solicitante. |
| Gestionar clientes | Sí | No | Cond. | Cond. | Vendedor solo ocasional/provisional en su ruta. |
| Fusionar clientes | Sí | No | No | Cond. | Revisión humana y auditoría. |
| Gestionar rutas/asignaciones | Sí | Cond. | No | Cond. | Conserva historial. |
| Preparar carga | Sí | Sí | No | Cond. | Para recorrido válido. |
| Confirmar entrega de carga | Sí | Sí | No | Cond. | Guarda actor y dispositivo. |
| Confirmar recepción de carga | No | No | Sí | No | Solo vendedor asignado. |
| Iniciar/finalizar recorrido | No | No | Sí | Cond. | Solo recorrido asignado. |
| Crear venta | Sí | No | Sí | No | Vendedor solo su ruta; servidor calcula. |
| Consultar venta propia | Sí | Cond. | Sí | Sí | Bodega solo datos necesarios. |
| Consultar venta ajena | Sí | Cond. | No | Sí | Según alcance de supervisión. |
| Editar/eliminar venta | No | No | No | No | Corrección solo por anulación. |
| Solicitar anulación | Sí | No | Sí | Sí | Motivo obligatorio. |
| Aprobar anulación | Sí | No | No | Cond. | Nunca el solicitante. |
| Registrar efectivo | Sí | Cond. | Sí | Cond. | Asociado a ruta/venta. |
| Verificar transferencia | Sí | No | No | Cond. | Nunca el vendedor que la registró. |
| Conceder crédito | Sí | No | No | Cond. | Cliente autorizado y límite. |
| Registrar merma | Sí | Sí | Sí | Sí | Cantidad/evidencia según política. |
| Aprobar merma pequeña | Sí | Sí | No | Sí | Bodega según límite; nunca reportante. |
| Aprobar merma extraordinaria | Sí | No | No | Cond. | Niveles configurados. |
| Registrar devolución | Sí | Sí | Sí | Sí | Vendedor reporta; bodega recibe. |
| Confirmar devolución física | Sí | Sí | No | Cond. | Cantidad verificada. |
| Consultar liquidación | Sí | Sí | Cond. | Sí | Vendedor solo la propia. |
| Cerrar liquidación | Sí | No | No | Cond. | Sin pendientes bloqueantes. |
| Consultar dashboard/reportes | Sí | Cond. | Cond. | Sí | Datos mínimos por rol. |
| Consultar auditoría | Sí | No | No | Cond. | Acceso restringido y auditado. |
| Registrar visita sin compra | No | No | Sí | No | GPS obligatorio + motivo predefinido ético. |
| Ver mapa de ruta (en curso) | No | No | Sí | Cond. | Solo la ruta propia mientras STARTED. |
| Ver historial geográfico | Sí | No | No | Cond. | Filtro por vendedor/fecha; sin acceso a datos de ventas de otros vendedores desde rol supervisor. |
| Registrar préstamo/devolución garrafón | Sí | No | Sí | No | En cliente/ruta; inmutable una vez creado. |
| Consultar saldos/historial garrafones | Sí | No | Sí | Sí | Disponible para vendedor en su ruta y auditoría. |
| Registrar abono de crédito (efectivo/transferencia) | Sí | No | Sí | No | Aplica a clientes con crédito; genera comprobante. |
| Verificar transferencia de abono | Sí | No | No | Cond. | Segregación obligatoria: nunca quien registró el abono. |
| Consultar estado de cuenta y cartera | Sí | No | Cond. | Sí | Vendedor solo saldo actual; oficina estado completo. |
| Activar/Desactivar permiso temporal de fotos de fachada | Sí | No | No | No | Interruptor empresarial general en Configuración de Empresa. |
| Registrar / Capturar foto de fachada de cliente | Sí | No | Cond. | Cond. | Vendedor solo cuando el switch temporal está habilitado; no modifica datos del cliente. |
| Eliminar foto de fachada de cliente | Sí | No | No | No | Exclusivo del Administrador. |
| Visualizar foto de fachada de cliente | Sí | Sí | Sí | Sí | Disponible en listados de clientes y panel de itinerario en ruta. |

## Rol Especializado: Administrador de Créditos (`ADMINISTRADOR_CREDITO`)

Creado para la gestión de cuentas por cobrar en oficina sin otorgar privilegios administrativos globales (usuarios, configuración fiscal, catálogos ni auditoría profunda):

| Operación | Permitido | Condición / Alcance |
|---|:---:|---|
| Registrar abono en efectivo o transferencia | Sí | En oficina para cualquier cliente. |
| Verificar transferencias de crédito | Cond. | Nunca si el mismo usuario registró el cobro. |
| Consultar estados de cuenta completos | Sí | Historial de cargos por venta, anulaciones y abonos. |
| Monitorear cartera deudora por ruta | Sí | Visualización de clientes con saldo vencido/pendiente. |
| Consultar saldos y resumen de garrafones por ruta | Sí | Monitoreo de envases pendientes en calle. |
| Emitir / descargar comprobante PDF de abono | Sí | Generación bajo demanda reutilizable. |
| Gestionar usuarios, catálogos o precios | No | Exclusivo del Administrador. |

Toda operación con **Sí** o **Cond.** también aplica autorización a nivel de recurso. Un rol nunca concede acceso automático a rutas, vendedores o entidades fuera de su alcance.
