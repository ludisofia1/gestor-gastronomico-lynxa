/*
 * Gestor Gastronómico LYNXA 2.0 — backend de demostración.
 *
 * La versión real corre un servidor Java (Spring Boot + H2) en la compu del local.
 * Para poder mostrarla en GitHub Pages, este archivo reemplaza al servidor dentro
 * del navegador: atiende las mismas rutas /api/... con las mismas reglas de negocio
 * (portadas de los servicios Java) y guarda los datos de prueba en el navegador.
 * Abriendo dos pestañas (por ejemplo Mozo y Cocina) los cambios se ven en ambas.
 */
(function () {
  'use strict';

  // En la demo cada pestaña nueva empieza en el ingreso, para poder entrar con otro rol.
  try {
    if (sessionStorage.getItem('app_token') === null) { localStorage.removeItem('app_token'); localStorage.removeItem('app_user'); }
  } catch (e) {}

  const CLAVE = 'gg-demo-datos-v1';
  const CLAVE_AVISO = 'gg-demo-aviso';
  const VERSION_DATOS = 3;

  // ---------- Fechas (siempre hora local, formato ISO sin zona, como Jackson) ----------
  const pad = (n, l = 2) => String(n).padStart(l, '0');
  const fechaDe = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const horaDe = d => pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  const momentoDe = d => fechaDe(d) + 'T' + horaDe(d);
  const ahora = () => momentoDe(new Date());
  const hoy = () => fechaDe(new Date());
  const aDate = s => {
    if (!s) return null;
    const [f, h] = String(s).split('T');
    const [y, m, d] = f.split('-').map(Number);
    const [hh, mm, ss] = (h || '00:00:00').split(':').map(x => parseInt(x, 10) || 0);
    return new Date(y, m - 1, d, hh, mm, ss);
  };
  const sumarHoras = (s, h) => momentoDe(new Date(aDate(s).getTime() + h * 3600e3));
  const sumarDias = (f, n) => { const d = aDate(f); d.setDate(d.getDate() + n); return fechaDe(d); };
  const horaNorm = h => { if (!h) return null; const p = String(h).split(':'); return pad(+p[0]) + ':' + pad(+p[1] || 0) + ':' + pad(+p[2] || 0); };

  // ---------- Errores con el mismo formato que el GlobalExceptionHandler ----------
  class ErrorApi extends Error { constructor(status, message) { super(message); this.status = status; } }
  const negocio = msg => new ErrorApi(400, msg);
  const noEncontrado = (que, id) => new ErrorApi(404, que + ' con id ' + id + ' no encontrado');

  const normalizar = t => String(t || '').trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ');
  const leerLista = t => !t || !String(t).trim() ? new Set() : new Set(String(t).split(',').map(normalizar).filter(Boolean));
  const vaACocina = (cat, sinCocina) => cat == null ? true : !leerLista(sinCocina).has(normalizar(cat));
  const subtotal = (precio, cant) => Math.ceil(precio * cant - 1e-9);
  const alPeso = m => Math.ceil(m - 1e-9);

  // ---------- Datos ----------
  let D = null;
  function cargar() {
    try { D = JSON.parse(localStorage.getItem(CLAVE)); } catch (e) { D = null; }
    if (!D || D.version !== VERSION_DATOS || D.sembradoEl !== hoy()) D = sembrar();
    return D;
  }
  function guardar() { try { localStorage.setItem(CLAVE, JSON.stringify(D)); } catch (e) {} }
  const nuevoId = tabla => (D.seq[tabla] = (D.seq[tabla] || 0) + 1);
  function avisar(tipo) {
    try { localStorage.setItem(CLAVE_AVISO, JSON.stringify({ tipo, t: Date.now(), r: Math.random() })); } catch (e) {}
  }
  window.addEventListener('storage', e => {
    if (e.key !== CLAVE_AVISO || !e.newValue) return;
    try {
      const { tipo } = JSON.parse(e.newValue);
      if (typeof window._alRecibirAvisoTiempoReal === 'function') window._alRecibirAvisoTiempoReal(tipo);
    } catch (x) {}
  });

  // ---------- Sesión ----------
  let USUARIO = null; // usuario de la petición en curso
  const tieneRol = r => USUARIO && USUARIO.rol === r;
  const usuarioDTO = u => ({ id: u.id, nombre: u.nombre, usuario: u.usuario, rol: u.rol, activo: u.activo !== false });

  // ---------- Config ----------
  const cfg = () => D.config;
  const etapas = () => {
    const c = cfg();
    return { pendiente: c.etapaPendiente !== false, preparacion: c.etapaPreparacion !== false, listo: c.etapaListo !== false };
  };
  const inicial = e => (!e.pendiente && e.preparacion ? 'PREPARACION' : 'PENDIENTE');
  const siguiente = (e, a) => ({
    PENDIENTE: e.preparacion ? 'PREPARACION' : e.listo ? 'LISTO' : 'ENTREGADO',
    PREPARACION: e.listo ? 'LISTO' : 'ENTREGADO',
    LISTO: 'ENTREGADO'
  })[a] || a;
  function permite(e, actual, nuevo) {
    if (actual === 'ENTREGADO' || actual === 'CANCELADO') return false;
    const deSiempre = (actual === 'PENDIENTE' && nuevo === 'PREPARACION') || (actual === 'PREPARACION' && nuevo === 'LISTO')
      || (actual === 'LISTO' && (nuevo === 'PREPARACION' || nuevo === 'ENTREGADO'));
    return deSiempre || nuevo === siguiente(e, actual) || (actual === 'LISTO' && nuevo === (e.preparacion ? 'PREPARACION' : 'PENDIENTE'));
  }

  // ---------- Productos ----------
  const producto = id => D.productos.find(p => p.id === Number(id));
  const productoDTO = p => p ? ({ id: p.id, nombre: p.nombre, descripcion: p.descripcion, precio: p.precio, costo: p.costo ?? null,
    precioEntera: p.precioEntera ?? null, variantes: p.variantes ?? null, activo: p.activo !== false, imagenUrl: p.imagenUrl ?? null, categoria: p.categoria }) : null;
  const tieneAcomp = p => p.descripcion && p.descripcion.includes('[acomp');
  function validarAcomp(p, elegido) {
    const m = /\[acomp-ops:([^\]]*)\]/.exec(p.descripcion || '');
    const ok = m && m[1].split(',').map(s => s.trim()).filter(Boolean).some(o => normalizar(o) === normalizar(elegido));
    if (!ok) throw negocio("El acompañamiento '" + elegido + "' de '" + p.nombre + "' ya no está. Volvé a elegirlo desde el menú actualizado.");
  }
  function leerVariantes(p) { try { return p.variantes ? JSON.parse(p.variantes) : []; } catch (e) { return []; } }
  function precioDe(p, variante) {
    if (variante == null) return p.precio;
    const sep = variante.indexOf(' · ');
    if (sep > 0 && tieneAcomp(p)) { validarAcomp(p, variante.substring(sep + 3).trim()); return precioDe(p, variante.substring(0, sep).trim()); }
    const vs = leerVariantes(p);
    if (vs.length) {
      const v = vs.find(x => String(x.nombre).trim().toLowerCase() === variante.toLowerCase());
      if (!v) throw negocio("La opción '" + variante + "' de '" + p.nombre + "' ya no está disponible. Volvé a elegirla desde el menú actualizado.");
      return Number(v.precio);
    }
    const me = p.precioEntera != null && p.precioEntera > 0;
    if (me && variante.toLowerCase() === 'entera') return p.precioEntera;
    if (me && variante.toLowerCase() === 'media') return p.precio;
    if (tieneAcomp(p)) { validarAcomp(p, variante); return p.precio; }
    throw negocio("'" + p.nombre + "' no tiene la opción '" + variante + "'. Volvé a elegirlo desde el menú actualizado.");
  }
  function productoActivo(id) {
    const p = producto(id);
    if (!p) throw noEncontrado('Producto', id);
    if (p.activo === false) throw negocio("El producto '" + p.nombre + "' no está disponible");
    return p;
  }
  const normVariante = v => (v == null || !String(v).trim()) ? null : String(v).trim();

  // ---------- Promociones (CalculoPromos) ----------
  function valeEn(pr, momento, canal) {
    if (!pr.activa || pr.eliminada) return false;
    const canalOk = canal === 'SALON' ? pr.paraSalon !== false : canal === 'DELIVERY' ? pr.paraDelivery !== false : pr.paraRetiro !== false;
    if (!canalOk) return false;
    const d = aDate(momento), dia = fechaDe(d), h = horaDe(d);
    if (pr.fechaDesde && dia < pr.fechaDesde) return false;
    if (pr.fechaHasta && dia > pr.fechaHasta) return false;
    const desde = horaNorm(pr.desde), hasta = horaNorm(pr.hasta);
    if (pr.dias && pr.dias.length) {
      let dow = d.getDay() || 7;
      if (desde && hasta && hasta < desde && h < hasta) dow = dow === 1 ? 7 : dow - 1;
      if (!pr.dias.includes(dow)) return false;
    }
    if (!desde || !hasta) return true;
    return hasta > desde ? (h >= desde && h < hasta) : (h >= desde || h < hasta);
  }
  function entra(pr, u, canal) {
    if (!valeEn(pr, u.momento, canal)) return false;
    if (pr.productoId != null) return pr.productoId === u.productoId;
    return pr.categoria != null && u.categoria != null && pr.categoria.trim().toLowerCase() === u.categoria.trim().toLowerCase();
  }
  function evaluar(pr, libres, canal) {
    if (pr.tipo === 'PORCENTAJE') {
      const pct = pr.porcentaje || 0;
      if (pct <= 0 || pct > 100) return null;
      const usadas = libres.filter(u => entra(pr, u, canal));
      return { pr, monto: Math.floor(usadas.reduce((s, u) => s + u.precio, 0) * pct / 100), usadas };
    }
    if (pr.tipo === 'LLEVA_PAGA') {
      const lleva = pr.lleva || 0, paga = pr.paga || 0;
      if (lleva < 2 || paga < 1 || paga >= lleva) return null;
      const ent = libres.filter(u => entra(pr, u, canal)).sort((a, b) => b.precio - a.precio);
      const usadas = []; let monto = 0;
      for (let g = 0; g < Math.floor(ent.length / lleva); g++) {
        const grupo = ent.slice(g * lleva, (g + 1) * lleva);
        usadas.push(...grupo);
        for (let i = paga; i < lleva; i++) monto += grupo[i].precio;
      }
      return { pr, monto: Math.floor(monto), usadas };
    }
    if (pr.tipo === 'COMBO') {
      const pide = pr.comboProductos || [], precio = pr.comboPrecio || 0;
      if (pide.length < 2 || precio <= 0) return null;
      let disp = libres.filter(u => valeEn(pr, u.momento, canal)).sort((a, b) => b.precio - a.precio);
      const usadas = []; let monto = 0;
      for (;;) {
        let juego = [], resto = disp.slice();
        for (const id of pide) {
          const i = resto.findIndex(x => x.productoId === id);
          if (i < 0) { juego = null; break; }
          juego.push(resto[i]); resto.splice(i, 1);
        }
        if (!juego) break;
        const suelto = juego.reduce((s, u) => s + u.precio, 0);
        if (suelto <= precio) break;
        monto += suelto - precio; usadas.push(...juego); disp = resto;
      }
      return { pr, monto: Math.floor(monto), usadas };
    }
    return null;
  }
  function calcularPromos(lineas, canal) {
    let libres = [];
    lineas.forEach(l => { for (let i = 0; i < Math.max(0, l.cantidad); i++) libres.push({ ...l, precio: l.precioUnitario }); });
    const pendientes = D.promos.filter(p => p.activa && !p.eliminada);
    const aplicadas = [];
    while (pendientes.length && libres.length) {
      let mejor = null;
      for (const p of pendientes) {
        const c = evaluar(p, libres, canal);
        if (c && c.monto >= 1 && (!mejor || c.monto > mejor.monto)) mejor = c;
      }
      if (!mejor) break;
      aplicadas.push({ promocionId: mejor.pr.id, nombre: mejor.pr.nombre, monto: mejor.monto });
      libres = libres.filter(u => !mejor.usadas.includes(u));
      pendientes.splice(pendientes.indexOf(mejor.pr), 1);
    }
    return aplicadas;
  }
  const canalDe = (tipo, mesa) => tipo === 'DELIVERY' ? 'DELIVERY' : (tipo === 'LOCAL' && mesa) ? 'SALON' : 'RETIRO';
  function promoDTO(p) {
    return { id: p.id, nombre: p.nombre, tipo: p.tipo, activa: !!p.activa, productoId: p.productoId ?? null, categoria: p.categoria ?? null,
      porcentaje: p.porcentaje ?? null, lleva: p.lleva ?? null, paga: p.paga ?? null, comboProductos: p.comboProductos || [],
      comboPrecio: p.comboPrecio ?? null, dias: p.dias || [], desde: p.desde ? horaNorm(p.desde).slice(0, 5) : null,
      hasta: p.hasta ? horaNorm(p.hasta).slice(0, 5) : null, fechaDesde: p.fechaDesde ?? null, fechaHasta: p.fechaHasta ?? null,
      paraSalon: p.paraSalon !== false, paraRetiro: p.paraRetiro !== false, paraDelivery: p.paraDelivery !== false,
      vigenteAhora: valeEn({ ...p, paraSalon: true, paraRetiro: true, paraDelivery: true }, ahora(), 'SALON') };
  }

  // ---------- Pedidos ----------
  const pedido = id => { const p = D.pedidos.find(x => x.id === Number(id)); if (!p) throw noEncontrado('Pedido', id); return p; };
  const pagado = p => p.ventaId != null && D.ventas.some(v => v.id === p.ventaId);
  const esComanda = p => p.porTarjetas === true;
  const esTarjeta = d => d.estado != null;
  const cancelada = d => d.estado === 'CANCELADO';
  const pasaPorCocina = d => d.vaACocina !== false;
  const esDelMozo = (p, u) => p.mozoId != null ? p.mozoId === u.id : u.id === p.creadoPorUsuarioId;
  const filtrarSegunRol = ps => !tieneRol('MOZO') ? ps : ps.filter(p => esDelMozo(p, USUARIO));
  function verificarPuedeEditar(p) {
    if (!tieneRol('MOZO')) return;
    if (!esDelMozo(p, USUARIO)) throw negocio('Solo podés editar los pedidos de tus propias mesas.');
  }
  function recalcularEstado(p, t) {
    if (!esComanda(p) || p.estado === 'CANCELADO') return;
    const act = p.detalles.filter(d => esTarjeta(d) && !cancelada(d));
    let n;
    if (!act.length) n = pagado(p) ? 'ENTREGADO' : 'CANCELADO';
    else if (act.some(d => pasaPorCocina(d) && d.estado === 'PENDIENTE')) n = 'PENDIENTE';
    else if (act.some(d => d.estado === 'PREPARACION')) n = 'PREPARACION';
    else if (pagado(p) && act.every(d => d.estado === 'ENTREGADO')) n = 'ENTREGADO';
    else n = 'LISTO';
    if (n === p.estado) return;
    p.estado = n;
    if (n === 'ENTREGADO') p.entregadoEn = t;
    if (n === 'CANCELADO') p.modificadoEn = t;
  }
  function recalcularTotal(p) {
    const vig = p.detalles.filter(d => !cancelada(d));
    const productos = vig.reduce((s, d) => s + d.subtotal, 0);
    const envio = p.costoEnvio || 0;
    const momentoPedido = p.fecha && p.hora ? p.fecha + 'T' + p.hora : ahora();
    const lineas = vig.map(d => { const pr = producto(d.productoId); return { productoId: d.productoId, categoria: pr ? pr.categoria : null,
      precioUnitario: d.precioUnitario, cantidad: d.cantidad, momento: d.creadoEn || momentoPedido }; });
    const apl = calcularPromos(lineas, canalDe(p.tipo, p.mesa));
    const promos = Math.min(apl.reduce((s, a) => s + a.monto, 0), productos);
    p.descuentoPromos = promos > 0 ? promos : null;
    p.descuentosDetalle = apl.length ? apl : null;
    const base = productos - promos;
    let manual = 0;
    if (p.descuentoManualTipo && p.descuentoManualValor != null) {
      manual = p.descuentoManualTipo === 'PORCENTAJE' ? Math.round(base * p.descuentoManualValor / 100) : Math.min(p.descuentoManualValor, base);
      manual = Math.max(0, manual);
    }
    p.descuentoManual = p.descuentoManualTipo ? manual : null;
    p.total = alPeso(Math.max(0, base - manual) + envio);
  }
  function descuentosDe(p) {
    const l = (p.descuentosDetalle || []).map(x => ({ ...x }));
    if (p.descuentoManual > 0) {
      const cuanto = p.descuentoManualTipo === 'PORCENTAJE' ? ' ' + Number(p.descuentoManualValor) + ' %' : '';
      l.push({ nombre: 'Descuento' + cuanto + ' · ' + p.descuentoManualMotivo, monto: p.descuentoManual, manual: true, motivo: p.descuentoManualMotivo });
    }
    return l;
  }
  function pedidoDTO(p) {
    const v = D.ventas.find(x => x.id === p.ventaId);
    const activo = ['PENDIENTE', 'PREPARACION', 'LISTO'].includes(p.estado);
    return {
      id: p.id, fecha: p.fecha, hora: p.hora, estado: p.estado, tipo: p.tipo, total: p.total, costoEnvio: p.costoEnvio ?? 0,
      nombreCliente: p.nombreCliente ?? null, telefonoCliente: p.telefonoCliente ?? null, direccionEntrega: p.direccionEntrega ?? null,
      mesa: p.mesa ?? null, creadoPorUsuarioId: p.creadoPorUsuarioId ?? null, creadoPorNombre: p.creadoPorNombre ?? null,
      mozoId: p.mozoId ?? null, mozoNombre: p.mozoNombre ?? null, motivoCancelacion: p.motivoCancelacion ?? null,
      canceladoPor: p.canceladoPor ?? null, canceladoEn: p.canceladoEn ?? null, entregadoAlCancelar: p.entregadoAlCancelar ?? null,
      modificadoEn: p.modificadoEn ?? null, detalleSnapshotAntesEdicion: p.detalleSnapshotAntesEdicion ?? null,
      horarioEntrega: p.horarioEntrega ?? null, metodoPagoPreferido: p.metodoPagoPreferido ?? null, entregadoEn: p.entregadoEn ?? null,
      pagado: !!v, metodoPagoCobrado: v ? v.metodoPago : null,
      detalles: p.detalles.map(d => ({ id: d.id, cantidad: d.cantidad, precioUnitario: d.precioUnitario, subtotal: d.subtotal,
        variante: d.variante ?? null, producto: productoDTO(producto(d.productoId)), estado: d.estado ?? null,
        vaACocina: esTarjeta(d) ? pasaPorCocina(d) : null, creadoEn: d.creadoEn ?? null, estadoEn: d.estadoEn ?? null,
        modificadoEn: d.modificadoEn ?? null, cantidadAnterior: d.modificadoEn ? (d.cantidadAnterior ?? null) : null })),
      subtotal: p.detalles.filter(d => !cancelada(d)).reduce((s, d) => s + (d.subtotal || 0), 0),
      descuentoPromos: p.descuentoPromos ?? null, descuentoManual: p.descuentoManual ?? null,
      descuentoManualTipo: p.descuentoManualTipo ?? null, descuentoManualValor: p.descuentoManualValor ?? null,
      descuentoManualMotivo: p.descuentoManualMotivo ?? null, descuentoManualPor: p.descuentoManualPor ?? null,
      descuentos: descuentosDe(p), cancelable: activo && !v, porTarjetas: esComanda(p), agregadoAMesaAbierta: false
    };
  }
  const nuevoDetalle = (pr, variante, precio, cantidad) => ({ id: nuevoId('detalle'), productoId: pr.id, cantidad, variante,
    precioUnitario: precio, costoUnitario: pr.costo ?? null, subtotal: subtotal(precio, cantidad), estado: null, vaACocina: null,
    creadoEn: null, estadoEn: null, modificadoEn: null, cantidadAnterior: null });
  function actualizarCantidad(d, c) {
    if (c > 500) throw negocio('La cantidad máxima por producto es 500.');
    d.cantidad = c; d.subtotal = subtotal(d.precioUnitario, c);
  }
  function agregarTarjetas(p, items) {
    const sin = cfg().categoriasSinCocina, ini = inicial(etapas()), t = ahora();
    for (const it of items) {
      const pr = productoActivo(it.productoId);
      const variante = normVariante(it.variante);
      if (it.cantidad > 500) throw negocio('La cantidad máxima por producto es 500.');
      const d = nuevoDetalle(pr, variante, precioDe(pr, variante), it.cantidad);
      d.vaACocina = vaACocina(pr.categoria, sin);
      d.estado = pasaPorCocina(d) ? ini : 'PENDIENTE';
      d.creadoEn = t; d.estadoEn = t;
      p.detalles.push(d);
    }
  }
  function normalizarMesa(m) {
    if (m == null || !String(m).trim()) return null;
    const l = String(m).trim();
    if (!/^\d{1,3}$/.test(l) || +l < 1) throw negocio('El número de mesa tiene que ser un número de 1 a 999.');
    return String(+l);
  }
  const comandasAbiertasDeMesa = mesa => D.pedidos.filter(p => p.tipo === 'LOCAL' && p.mesa === mesa && p.porTarjetas
    && !['ENTREGADO', 'CANCELADO'].includes(p.estado) && !pagado(p)).sort((a, b) => b.id - a.id);
  function mozoElegido(mozoId, mesaNueva) {
    if (mozoId == null) {
      const hay = D.usuarios.some(u => u.rol === 'MOZO' && u.activo !== false);
      if (mesaNueva && hay) throw negocio('Elegí qué mozo atiende la mesa.');
      return null;
    }
    const m = D.usuarios.find(u => u.id === Number(mozoId));
    if (!m) throw negocio('Ese mozo no existe.');
    if (m.rol !== 'MOZO' || m.activo === false) throw negocio('Elegí un mozo activo para la mesa.');
    return m;
  }
  function capturarSnapshot(p) {
    if (p.detalleSnapshotAntesEdicion != null) return;
    p.detalleSnapshotAntesEdicion = JSON.stringify(p.detalles.map(d => { const pr = producto(d.productoId);
      return { nombre: pr ? pr.nombre : null, categoria: pr ? pr.categoria : null, variante: d.variante, cantidad: d.cantidad }; }));
  }
  function buscarEditable(id) {
    const p = pedido(id);
    verificarPuedeEditar(p);
    if (esComanda(p)) {
      if (pagado(p)) throw negocio('La mesa ya está cobrada. Si piden algo más, cargalo y se abre una cuenta nueva.');
      if (p.estado === 'ENTREGADO' || p.estado === 'CANCELADO') throw negocio('La comanda de esa mesa ya está cerrada.');
      return p;
    }
    if (p.estado !== 'PENDIENTE' && p.estado !== 'PREPARACION') throw negocio('Solo se pueden modificar pedidos pendientes o en preparación.');
    if (pagado(p)) throw negocio('El pedido ya está cobrado y no se puede modificar. Si piden algo más, cargalo como un pedido nuevo.');
    return p;
  }
  function guardarYAvisarPedido(p) { avisar('pedidos'); return pedidoDTO(p); }
  function guardarEdicion(p) { p.modificadoEn = ahora(); recalcularTotal(p); return guardarYAvisarPedido(p); }
  const tarjeta = (p, did) => { const d = p.detalles.find(x => x.id === Number(did)); if (!d) throw noEncontrado('Plato de la comanda', did); return d; };
  const nombreEstado = e => ({ PENDIENTE: 'nuevo', PREPARACION: 'en preparación', LISTO: 'listo', ENTREGADO: 'entregado', CANCELADO: 'cancelado' })[e];

  function crearPedido(dto) {
    const yo = USUARIO;
    if (yo.rol === 'COCINA') throw negocio('Cocina no carga pedidos.');
    if (yo.rol === 'MOZO' && dto.tipo !== 'LOCAL') throw negocio('El mozo solo puede cargar pedidos de mesa.');
    if (!dto.detalles || !dto.detalles.length) throw negocio('El pedido tiene que tener al menos un producto.');
    const pago = dto.metodoPagoPreferido;
    if (pago) {
      if (dto.tipo === 'DELIVERY' && pago === 'TARJETA') throw negocio('El delivery no se puede pagar con tarjeta. Elegí efectivo o transferencia.');
      const ac = cfg().pagosAceptados;
      if (ac && !ac.split(',').map(s => s.trim().toUpperCase()).includes(pago)) throw negocio('Ese medio de pago no está habilitado en Configuración.');
    }
    const mesa = normalizarMesa(dto.mesa);
    if (yo.rol === 'MOZO' && !mesa) throw negocio('Falta el número de mesa.');
    const sinNombre = !dto.nombreCliente || !String(dto.nombreCliente).trim();
    if (dto.tipo === 'LOCAL') { if (!mesa && sinNombre) throw negocio('Falta el número de mesa.'); }
    else if (sinNombre) throw negocio('El nombre del cliente es obligatorio');
    if (dto.tipo === 'DELIVERY' && (!dto.direccionEntrega || !String(dto.direccionEntrega).trim())) throw negocio('El delivery requiere una dirección de entrega');
    const comandaDeMesa = dto.tipo === 'LOCAL' && mesa;
    let mozo = null;
    if (comandaDeMesa) {
      const abierta = comandasAbiertasDeMesa(mesa)[0];
      if (abierta) {
        if (yo.rol === 'MOZO' && !esDelMozo(abierta, yo)) {
          const quien = abierta.mozoNombre || abierta.creadoPorNombre || 'otro mozo';
          throw negocio('La mesa ' + abierta.mesa + ' la atiende ' + quien + '. Que lo cargue ' + quien + ' o el cajero.');
        }
        agregarTarjetas(abierta, dto.detalles);
        recalcularTotal(abierta);
        recalcularEstado(abierta, ahora());
        avisar('pedidos');
        const r = pedidoDTO(abierta); r.agregadoAMesaAbierta = true; return r;
      }
      mozo = yo.rol === 'MOZO' ? yo : mozoElegido(dto.mozoId, true);
    }
    const t = new Date();
    const p = { id: nuevoId('pedido'), fecha: fechaDe(t), hora: horaDe(t), estado: inicial(etapas()), tipo: dto.tipo,
      creadoPorUsuarioId: yo.id, creadoPorNombre: yo.nombre, nombreCliente: dto.nombreCliente || null,
      telefonoCliente: dto.telefonoCliente || null, direccionEntrega: dto.direccionEntrega || null,
      horarioEntrega: dto.horarioEntrega ? horaNorm(dto.horarioEntrega) : null, mesa, metodoPagoPreferido: pago || null,
      porTarjetas: comandaDeMesa ? true : null, mozoId: mozo ? mozo.id : null, mozoNombre: mozo ? mozo.nombre : null, detalles: [] };
    if (comandaDeMesa) agregarTarjetas(p, dto.detalles);
    else {
      for (const it of dto.detalles) {
        const pr = productoActivo(it.productoId), v = normVariante(it.variante);
        p.detalles.push(nuevoDetalle(pr, v, precioDe(pr, v), it.cantidad));
      }
      const sin = cfg().categoriasSinCocina;
      if (p.detalles.every(d => { const pr = producto(d.productoId); return pr && !vaACocina(pr.categoria, sin); })) p.estado = 'LISTO';
    }
    p.costoEnvio = dto.tipo === 'DELIVERY' ? (cfg().costoDelivery > 0 ? cfg().costoDelivery : 0) : 0;
    recalcularTotal(p);
    recalcularEstado(p, ahora());
    D.pedidos.push(p);
    avisar('pedidos');
    return pedidoDTO(p);
  }
  function cambiarEstado(id, nuevo) {
    const p = pedido(id);
    if (esComanda(p)) throw negocio('Esta mesa se maneja por tarjetas: cambiá el estado de cada plato.');
    if (nuevo === 'CANCELADO') throw negocio('Para cancelar un pedido usá el botón Cancelar.');
    if (nuevo === 'ENTREGADO' && !pagado(p)) throw negocio('El pedido se marca como entregado al cobrarlo.');
    if (!permite(etapas(), p.estado, nuevo)) throw negocio('No se puede pasar el pedido de ' + p.estado + ' a ' + nuevo + '.');
    p.estado = nuevo;
    if (nuevo === 'ENTREGADO') p.entregadoEn = ahora();
    if (nuevo === 'LISTO') { p.modificadoEn = null; p.detalleSnapshotAntesEdicion = null; }
    return guardarYAvisarPedido(p);
  }
  function cancelarPedido(id, motivo) {
    const p = pedido(id);
    verificarPuedeEditar(p);
    if (tieneRol('COCINA')) throw negocio('Cocina no cancela pedidos. Avisale al mozo o al cajero.');
    if (tieneRol('MOZO') && !esComanda(p)) throw negocio('Este pedido lo cancela el cajero.');
    if (p.estado === 'CANCELADO') throw negocio('El pedido ya está cancelado');
    if (p.estado === 'ENTREGADO') throw negocio('No se puede cancelar un pedido ya entregado');
    if (pagado(p)) throw negocio('El pedido ya está cobrado. Para cancelarlo, primero anulá el cobro en Ventas (detalle de la caja → ANULAR COBRO).');
    const entregado = esComanda(p) ? p.detalles.filter(d => d.estado === 'ENTREGADO').reduce((s, d) => s + (d.subtotal || 0), 0) : 0;
    const texto = (motivo || '').trim();
    if (entregado > 0 && texto.length < 3) throw negocio('La mesa tiene platos entregados: escribí el motivo de la cancelación.');
    if (texto.length > 200) throw negocio('El motivo no puede superar los 200 caracteres.');
    const t = ahora();
    Object.assign(p, { estado: 'CANCELADO', modificadoEn: t, canceladoEn: t, canceladoPor: USUARIO.nombre,
      motivoCancelacion: texto || null, entregadoAlCancelar: entregado > 0 ? entregado : null });
    return guardarYAvisarPedido(p);
  }
  function agregarDetalle(id, it) {
    const p = buscarEditable(id);
    if (esComanda(p)) { agregarTarjetas(p, [it]); recalcularTotal(p); recalcularEstado(p, ahora()); return guardarYAvisarPedido(p); }
    const pr = productoActivo(it.productoId), v = normVariante(it.variante), precio = precioDe(pr, v);
    capturarSnapshot(p);
    const ex = p.detalles.find(d => d.productoId === pr.id && (d.variante ?? null) === v);
    if (ex) actualizarCantidad(ex, ex.cantidad + it.cantidad); else p.detalles.push(nuevoDetalle(pr, v, precio, it.cantidad));
    return guardarEdicion(p);
  }
  function cambiarCantidad(id, did, cant) {
    const p = buscarEditable(id);
    if (esComanda(p)) {
      if (cant <= 0) return cancelarTarjeta(id, did);
      const t = tarjeta(p, did);
      if (cancelada(t)) throw negocio('Ese plato está cancelado. Si lo quieren, agregalo de nuevo.');
      if (t.estado !== 'PENDIENTE' && t.estado !== 'PREPARACION') throw negocio('Ese plato ya está listo o entregado. Si piden más, agregalo como uno nuevo.');
      const antes = t.cantidadAnterior != null ? t.cantidadAnterior : t.cantidad;
      actualizarCantidad(t, cant);
      t.cantidadAnterior = antes === cant ? null : antes;
      t.modificadoEn = antes === cant ? null : ahora();
      recalcularTotal(p);
      return guardarYAvisarPedido(p);
    }
    capturarSnapshot(p);
    if (cant <= 0) p.detalles = p.detalles.filter(d => d.id !== Number(did));
    else { const d = p.detalles.find(x => x.id === Number(did)); if (!d) throw noEncontrado('Detalle de pedido', did); actualizarCantidad(d, cant); }
    return guardarEdicion(p);
  }
  function eliminarDetalle(id, did) {
    if (esComanda(pedido(id))) return cancelarTarjeta(id, did);
    const p = buscarEditable(id);
    capturarSnapshot(p);
    p.detalles = p.detalles.filter(d => d.id !== Number(did));
    return guardarEdicion(p);
  }
  function buscarComanda(id) { const p = pedido(id); if (!esComanda(p)) throw negocio('Este pedido no es una comanda de mesa por tarjetas.'); return p; }
  function cambiarEstadoTarjeta(id, did, nuevo) {
    const p = buscarComanda(id);
    verificarPuedeEditar(p);
    const t = tarjeta(p, did);
    if (nuevo === 'CANCELADO') return cancelarTarjeta(id, did);
    if (p.estado === 'CANCELADO') throw negocio('La comanda está cancelada.');
    const actual = t.estado;
    if (actual == null) throw negocio('Ese producto no es una tarjeta de la comanda.');
    const cierre = pagado(p) && nuevo === 'ENTREGADO' && actual !== 'ENTREGADO' && actual !== 'CANCELADO' && (tieneRol('ADMIN') || tieneRol('CAJERO'));
    const valido = cierre || (pasaPorCocina(t) ? permite(etapas(), actual, nuevo) : actual === 'PENDIENTE' && nuevo === 'ENTREGADO');
    if (!valido) throw negocio('Ese plato no puede pasar de ' + nombreEstado(actual) + ' a ' + nombreEstado(nuevo) + '.');
    const entrega = nuevo === 'ENTREGADO';
    if (tieneRol('COCINA') && entrega) throw negocio('Cocina lo marca como listo; lo entrega el mozo.');
    if (tieneRol('MOZO') && !entrega) throw negocio('Los estados de cocina los cambia cocina.');
    const ts = ahora();
    t.estado = nuevo; t.estadoEn = ts;
    if (nuevo === 'LISTO') { t.modificadoEn = null; t.cantidadAnterior = null; }
    recalcularEstado(p, ts);
    return guardarYAvisarPedido(p);
  }
  function cancelarTarjeta(id, did) {
    if (tieneRol('COCINA')) throw negocio('Cocina no saca platos. Avisale al mozo o al cajero.');
    const p = buscarComanda(id);
    verificarPuedeEditar(p);
    const t = tarjeta(p, did);
    if (pagado(p)) throw negocio('La mesa ya está cobrada. Para sacar un plato, primero anulá el cobro en Ventas (detalle de la caja → ANULAR COBRO).');
    if (p.estado === 'CANCELADO') throw negocio('La comanda ya está cancelada.');
    if (cancelada(t)) throw negocio('Ese plato ya está cancelado.');
    if (t.estado === 'ENTREGADO' && !tieneRol('ADMIN') && !tieneRol('CAJERO')) throw negocio('Ese plato ya se entregó. Para sacarlo de la cuenta, pedíselo al cajero.');
    const ts = ahora();
    t.estado = 'CANCELADO'; t.estadoEn = ts;
    recalcularTotal(p);
    recalcularEstado(p, ts);
    return guardarYAvisarPedido(p);
  }
  function datosCliente(id, dto) {
    const p = buscarEditable(id);
    if (dto.mozoId != null && Number(dto.mozoId) !== p.mozoId) {
      if (!esComanda(p)) throw negocio('Solo las mesas tienen mozo asignado.');
      if (tieneRol('MOZO')) throw negocio('El mozo de la mesa lo cambia el cajero o el admin.');
      const m = mozoElegido(dto.mozoId, false);
      p.mozoId = m.id; p.mozoNombre = m.nombre;
    }
    if (dto.nombreCliente != null) p.nombreCliente = dto.nombreCliente;
    if (dto.telefonoCliente != null) p.telefonoCliente = dto.telefonoCliente;
    if (dto.direccionEntrega != null) p.direccionEntrega = dto.direccionEntrega;
    if (dto.mesa != null) {
      const mesa = normalizarMesa(dto.mesa);
      if (esComanda(p) && mesa && mesa !== p.mesa && comandasAbiertasDeMesa(mesa).length) throw negocio('La mesa ' + mesa + ' ya tiene una comanda abierta.');
      if (esComanda(p) && !mesa) throw negocio('Falta el número de mesa.');
      if (!mesa && p.tipo === 'LOCAL' && !(p.nombreCliente || '').trim()) throw negocio('Falta el número de mesa.');
      p.mesa = mesa;
    }
    p.modificadoEn = ahora();
    return guardarYAvisarPedido(p);
  }
  function juntar(id, mesaDestino) {
    const o = buscarEditable(id);
    if (!esComanda(o)) throw negocio('Solo se pueden juntar mesas.');
    const mesa = normalizarMesa(mesaDestino);
    if (!mesa) throw negocio('Falta el número de mesa.');
    if (mesa === o.mesa) throw negocio('Es la misma mesa.');
    const d = comandasAbiertasDeMesa(mesa)[0];
    if (!d) throw negocio('La mesa ' + mesa + ' no tiene una comanda abierta.');
    verificarPuedeEditar(d);
    o.detalles.forEach(x => d.detalles.push({ ...x, id: nuevoId('detalle'), cantidadAnterior: null }));
    recalcularTotal(d); recalcularEstado(d, ahora());
    D.pedidos = D.pedidos.filter(x => x.id !== o.id);
    avisar('pedidos');
    return pedidoDTO(d);
  }
  function buscarParaDescuento(id) {
    const p = pedido(id);
    if (pagado(p)) throw negocio('El pedido ya está cobrado: el descuento no se puede cambiar.');
    if (p.estado === 'CANCELADO') throw negocio('El pedido está cancelado.');
    return p;
  }
  function aplicarDescuento(id, dto) {
    if (!tieneRol('ADMIN') && !tieneRol('CAJERO')) throw negocio('Solo el administrador o el cajero pueden hacer descuentos.');
    const tipo = String(dto.tipo || '').trim().toUpperCase();
    if (tipo !== 'PORCENTAJE' && tipo !== 'MONTO') throw negocio('Elegí si el descuento es un porcentaje o un monto fijo.');
    const valor = Number(dto.valor);
    if (!(valor > 0)) throw negocio('El descuento tiene que ser mayor a cero.');
    if (tipo === 'PORCENTAJE' && valor > 100) throw negocio('El porcentaje no puede pasar de 100.');
    const motivo = String(dto.motivo || '').trim();
    if (!motivo) throw negocio('Escribí el motivo del descuento.');
    const p = buscarParaDescuento(id);
    Object.assign(p, { descuentoManualTipo: tipo, descuentoManualValor: tipo === 'PORCENTAJE' ? valor : Math.round(valor),
      descuentoManualMotivo: motivo, descuentoManualPor: USUARIO.nombre, descuentoManualEn: ahora() });
    recalcularTotal(p);
    return guardarYAvisarPedido(p);
  }
  function quitarDescuento(id) {
    if (!tieneRol('ADMIN') && !tieneRol('CAJERO')) throw negocio('Solo el administrador o el cajero pueden quitar descuentos.');
    const p = buscarParaDescuento(id);
    Object.assign(p, { descuentoManualTipo: null, descuentoManualValor: null, descuentoManualMotivo: null, descuentoManualPor: null, descuentoManualEn: null, descuentoManual: null });
    recalcularTotal(p);
    return guardarYAvisarPedido(p);
  }
  function calcularPromosDTO(dto) {
    const t = ahora(), lineas = []; let productos = 0;
    for (const it of dto.detalles || []) {
      if (!it || it.productoId == null || !(it.cantidad > 0)) continue;
      const pr = producto(it.productoId); if (!pr) continue;
      let precio; try { precio = precioDe(pr, normVariante(it.variante)); } catch (e) { continue; }
      const c = Math.min(it.cantidad, 500);
      productos += subtotal(precio, c);
      lineas.push({ productoId: pr.id, categoria: pr.categoria, precioUnitario: precio, cantidad: c, momento: t });
    }
    const apl = calcularPromos(lineas, canalDe(dto.tipo, dto.mesa));
    return { subtotal: productos, descuento: Math.min(apl.reduce((s, a) => s + a.monto, 0), productos), descuentos: apl };
  }
  function mesasOcupadas() {
    return D.pedidos.filter(p => !['ENTREGADO', 'CANCELADO'].includes(p.estado) && esComanda(p) && p.mesa)
      .map(p => ({ mesa: p.mesa, pedidoId: p.id, mozoId: p.mozoId ?? null, mozoNombre: p.mozoNombre || p.creadoPorNombre,
        cobrada: pagado(p), propia: !!USUARIO && esDelMozo(p, USUARIO) }));
  }
  const activos = () => D.pedidos.filter(p => !['ENTREGADO', 'CANCELADO'].includes(p.estado))
    .sort((a, b) => (b.fecha + b.hora).localeCompare(a.fecha + a.hora));

  // ---------- Ventas y caja ----------
  const inicioCaja = () => cfg().cierreCaja || null;
  const cajaAbierta = () => cfg().cajaAbierta !== false;
  function calcularJornada(momento, apertura) {
    if (apertura && momento >= apertura && momento < sumarHoras(apertura, 24)) return apertura.slice(0, 10);
    return momento.slice(0, 10);
  }
  const jornadaActual = () => calcularJornada(ahora(), inicioCaja());
  const momentoVenta = v => v.fecha + 'T' + v.hora;
  const ventasDesde = desde => D.ventas.filter(v => momentoVenta(v) >= desde);
  const pedidoDeVenta = v => D.pedidos.find(p => p.id === v.pedidoId);
  const esDelivery = v => { const p = pedidoDeVenta(v); return p && p.tipo === 'DELIVERY'; };
  const envioDe = v => { const p = pedidoDeVenta(v); return p && p.costoEnvio ? p.costoEnvio : 0; };
  function itemsDe(p) {
    if (!p) return [];
    const m = new Map();
    p.detalles.forEach(d => { if (cancelada(d)) return; const pr = producto(d.productoId); if (!pr) return;
      const n = pr.nombre + (d.variante ? ' (' + d.variante + ')' : ''); m.set(n, (m.get(n) || 0) + (d.cantidad || 0)); });
    return [...m].map(([n, c]) => c + 'x ' + n);
  }
  function ventaDTO(v) {
    const p = pedidoDeVenta(v);
    const nombre = p ? (p.nombreCliente && p.nombreCliente.trim() ? p.nombreCliente : p.mesa ? 'Mesa ' + p.mesa : null) : null;
    return { id: v.id, fecha: v.fecha, jornada: v.jornada, hora: v.hora, total: v.total, descuento: v.descuento ?? null,
      descuentos: v.descuentosDetalle || [], metodoPago: v.metodoPago, pedidoId: p ? p.id : null, nombreCliente: nombre,
      tipoPedido: p ? p.tipo : null, mesa: p ? p.mesa ?? null : null, costoEnvio: envioDe(v), metodoPagoOriginal: v.metodoPagoOriginal ?? null,
      corregidoPor: v.corregidoPor ?? null, corregidoEn: v.corregidoEn ?? null,
      mozoNombre: p && p.mesa ? (p.mozoNombre || p.creadoPorNombre) : null, cobradoPor: v.cobradoPor ?? null, items: itemsDe(p) };
  }
  function porMetodo(ventas) {
    const r = {};
    ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA'].forEach(m => { const l = ventas.filter(v => v.metodoPago === m);
      r[m] = { cantidad: l.length, total: l.reduce((s, v) => s + (v.total || 0), 0) }; });
    return r;
  }
  const movsEntre = (desde, hasta) => D.movimientos.filter(m => m.fechaHora >= desde && (hasta == null || m.fechaHora < hasta)).sort((a, b) => a.fechaHora.localeCompare(b.fechaHora));
  const anuladasEntre = (desde, hasta) => D.anuladas.filter(a => a.anuladaEn >= desde && (hasta == null || a.anuladaEn < hasta));
  function arqueo(ventas, movs) {
    const suma = t => movs.filter(m => m.tipo === t && !m.anuladoEn).reduce((s, m) => s + (m.monto || 0), 0);
    const fondo = suma('FONDO'), retiros = suma('RETIRO'), gastos = suma('GASTO');
    const ef = ventas.filter(v => v.metodoPago === 'EFECTIVO').reduce((s, v) => s + (v.total || 0), 0);
    return { fondoInicial: fondo, ventasEfectivo: ef, retiros, gastos, efectivoEsperado: fondo + ef - retiros - gastos };
  }
  function cancelacionesEntre(desde, hasta) {
    return D.pedidos.filter(p => p.entregadoAlCancelar != null && p.canceladoEn && p.canceladoEn >= desde && p.canceladoEn <= hasta)
      .map(p => ({ pedidoId: p.id, mesa: p.mesa, motivo: p.motivoCancelacion, canceladoPor: p.canceladoPor, canceladoEn: p.canceladoEn, entregado: p.entregadoAlCancelar }));
  }
  function sesion(apertura, cierre, ventas, abierta, movs, anuladas) {
    const total = ventas.reduce((s, v) => s + (v.total || 0), 0);
    const del = ventas.filter(esDelivery), totDel = del.reduce((s, v) => s + (v.total || 0), 0);
    const a = arqueo(ventas, movs);
    return { apertura, cierre, total, cantidadVentas: ventas.length, totalLocal: total - totDel, totalDelivery: totDel,
      cantidadDelivery: del.length, abierta, ventas: ventas.slice().sort((x, y) => momentoVenta(x).localeCompare(momentoVenta(y))).map(ventaDTO),
      porMetodoPago: porMetodo(ventas), movimientos: movs, anuladas, cancelacionesConEntregados: [], ...a,
      efectivoContado: null, diferencia: null, cerradaPor: null };
  }
  function registrarVenta(dto) {
    if (!cajaAbierta()) throw negocio('La caja está cerrada. Abrila antes de cobrar.');
    const p = pedido(dto.pedidoId);
    if (p.estado === 'ENTREGADO' || p.estado === 'CANCELADO') throw negocio('No se puede cobrar un pedido ' + p.estado.toLowerCase() + '.');
    if (pagado(p)) throw negocio('Este pedido ya está cobrado.');
    if (!dto.metodoPago) throw negocio('Elegí el medio de pago.');
    const t = new Date(), m = momentoDe(t);
    const desc = (p.descuentoPromos || 0) + (p.descuentoManual || 0);
    const detalle = [...(p.descuentosDetalle || []).map(x => ({ tipo: 'PROMO', nombre: x.nombre, monto: x.monto })),
      ...(p.descuentoManual > 0 ? [{ tipo: 'MANUAL', nombre: p.descuentoManualMotivo, monto: p.descuentoManual, por: p.descuentoManualPor }] : [])];
    const v = { id: nuevoId('venta'), fecha: fechaDe(t), hora: horaDe(t), jornada: jornadaActual(), total: p.total,
      descuento: desc > 0 ? desc : null, descuentosDetalle: detalle.length ? detalle : null, metodoPago: dto.metodoPago,
      pedidoId: p.id, cobradoPor: USUARIO.nombre };
    D.ventas.push(v);
    p.ventaId = v.id;
    if (esComanda(p)) recalcularEstado(p, m);
    else if (dto.entregar !== false) { p.estado = 'ENTREGADO'; p.entregadoEn = m; }
    avisar('pedidos');
    return ventaDTO(v);
  }
  function montoDeCaja(m, nombre) {
    if (m == null) return null;
    m = Number(m);
    if (isNaN(m) || m < 0) throw negocio(nombre + ' no puede ser negativo.');
    if (m > 10000000) throw negocio(nombre + ' no puede superar $10.000.000.');
    if (m !== Math.floor(m)) throw negocio(nombre + ' va en pesos enteros, sin centavos.');
    return m;
  }
  function cajaActual() {
    if (!cajaAbierta()) return { abierta: false, total: 0, cantidadVentas: 0, ventas: [], movimientos: [], anuladas: [] };
    const t = ahora(), desde = inicioCaja() || hoy() + 'T00:00:00', hasta = sumarHoras(t, 1 / 60);
    const s = sesion(desde, null, ventasDesde(desde), true, movsEntre(desde, hasta), anuladasEntre(desde, hasta));
    s.cancelacionesConEntregados = cancelacionesEntre(desde, hasta);
    return s;
  }
  function estadoCaja() {
    const abierta = cajaAbierta();
    const e = { abiertaDesde: inicioCaja(), abierta, jornadaActual: jornadaActual() };
    if (abierta) {
      const desde = inicioCaja() || hoy() + 'T00:00:00';
      const movs = movsEntre(desde, sumarHoras(ahora(), 1 / 60));
      Object.assign(e, arqueo(ventasDesde(desde), movs), { movimientos: movs });
    }
    return e;
  }
  function cerrarCaja(dto) {
    if (!cajaAbierta()) throw negocio('La caja ya está cerrada.');
    const contado = montoDeCaja(dto && dto.efectivoContado, 'El efectivo contado');
    const t = ahora(), desde = inicioCaja() || hoy() + 'T00:00:00';
    const ventas = ventasDesde(desde);
    const total = ventas.reduce((s, v) => s + (v.total || 0), 0);
    const a = arqueo(ventas, movsEntre(desde, sumarHoras(t, 1 / 3600)));
    const dif = contado != null ? contado - a.efectivoEsperado : null;
    D.cierres.push({ id: nuevoId('cierre'), fechaApertura: desde, fechaCierre: t, totalVentas: total, cantidadVentas: ventas.length,
      efectivoEsperado: a.efectivoEsperado, efectivoContado: contado, diferencia: dif, cerradaPor: USUARIO.nombre });
    cfg().cierreCaja = t; cfg().cajaAbierta = false;
    const del = ventas.filter(esDelivery).reduce((s, v) => s + (v.total || 0), 0);
    avisar('pedidos');
    return { cerradaEn: t, totalCerrado: total, cantidadVentas: ventas.length, totalDelivery: del, totalLocal: total - del, ...a, efectivoContado: contado, diferencia: dif };
  }
  function abrirCaja(dto) {
    if (cajaAbierta()) throw negocio('La caja ya está abierta.');
    const fondo = montoDeCaja(dto && dto.fondoInicial, 'El cambio inicial');
    const t = ahora();
    cfg().cierreCaja = t; cfg().cajaAbierta = true;
    if (fondo > 0) D.movimientos.push({ id: nuevoId('mov'), fechaHora: t, tipo: 'FONDO', monto: fondo, motivo: 'Cambio inicial',
      usuario: USUARIO.nombre, anuladoEn: null, anuladoPor: null, motivoAnulacion: null });
    avisar('pedidos');
    return null;
  }
  const lineaCaja = c => ({ id: c.id, apertura: c.fechaApertura, cierre: c.fechaCierre, total: c.totalVentas, cantidadVentas: c.cantidadVentas, diferencia: c.diferencia, cerradaPor: c.cerradaPor });
  function cajasCerradas(q) {
    if (q.fecha) {
      const ini = q.fecha + 'T00:00:00', fin = sumarDias(q.fecha, 1) + 'T00:00:00';
      return D.cierres.filter(c => c.fechaApertura < fin && c.fechaCierre >= ini).map(lineaCaja);
    }
    const lim = Math.max(1, Math.min(Number(q.limite) || 30, 100));
    return D.cierres.slice().sort((a, b) => b.fechaApertura.localeCompare(a.fechaApertura)).slice(0, lim).map(lineaCaja);
  }
  function sesionesDe(jornada) {
    const t = ahora(), cajas = [];
    D.cierres.slice().sort((a, b) => a.fechaApertura.localeCompare(b.fechaApertura)).forEach(c => {
      if (c.fechaApertura > jornada + 'T23:59:59' || c.fechaApertura < sumarDias(jornada, -31)) return;
      const ventas = D.ventas.filter(v => momentoVenta(v) >= c.fechaApertura && momentoVenta(v) < c.fechaCierre);
      if (c.fechaApertura.slice(0, 10) === jornada || ventas.some(v => v.jornada === jornada || v.fecha === jornada)) {
        const s = sesion(c.fechaApertura, c.fechaCierre, ventas, false, movsEntre(c.fechaApertura, c.fechaCierre), anuladasEntre(c.fechaApertura, c.fechaCierre));
        Object.assign(s, { efectivoContado: c.efectivoContado, diferencia: c.diferencia, cerradaPor: c.cerradaPor,
          cancelacionesConEntregados: cancelacionesEntre(c.fechaApertura, c.fechaCierre) });
        if (c.efectivoEsperado != null) s.efectivoEsperado = c.efectivoEsperado;
        cajas.push(s);
      }
    });
    if (cajaAbierta()) {
      const desde = inicioCaja() || hoy() + 'T00:00:00';
      const ventas = ventasDesde(desde);
      if (jornada === jornadaActual() || desde.slice(0, 10) === jornada || ventas.some(v => v.jornada === jornada || v.fecha === jornada)) {
        const s = sesion(desde, null, ventas, true, movsEntre(desde, null), anuladasEntre(desde, null));
        s.cancelacionesConEntregados = cancelacionesEntre(desde, sumarHoras(t, 24));
        cajas.push(s);
      }
    }
    const en = new Set(cajas.flatMap(c => c.ventas.map(v => v.id)));
    const sueltas = D.ventas.filter(v => v.jornada === jornada && !en.has(v.id));
    if (sueltas.length) cajas.push(sesion(null, null, sueltas, false, [], []));
    return cajas;
  }
  function informe(desde, hasta) {
    if (!desde || !hasta) throw negocio('Indicá las fechas del informe');
    if (hasta < desde) throw negocio('La fecha final no puede ser anterior a la inicial');
    const ventas = D.ventas.filter(v => v.jornada >= desde && v.jornada <= hasta);
    const total = ventas.reduce((s, v) => s + (v.total || 0), 0);
    const envios = ventas.reduce((s, v) => s + envioDe(v), 0);
    const del = ventas.filter(esDelivery), totDel = del.reduce((s, v) => s + (v.total || 0), 0);
    const porClave = new Map();
    ventas.forEach(v => { const p = pedidoDeVenta(v); if (!p) return;
      p.detalles.forEach(d => { if (cancelada(d)) return; const pr = producto(d.productoId); if (!pr) return;
        const k = normalizar(pr.nombre) + '|' + normalizar(d.variante || '');
        const x = porClave.get(k) || { nombre: pr.nombre, categoria: pr.categoria, variante: d.variante ?? null, unidades: 0, ingreso: 0 };
        x.unidades += d.cantidad; x.ingreso += d.subtotal; porClave.set(k, x); }); });
    const grupos = new Map();
    ventas.forEach(v => (v.descuentosDetalle || []).forEach(d => {
      const k = (d.tipo || 'PROMO') + '|' + normalizar(d.nombre);
      const g = grupos.get(k) || { tipo: d.tipo || 'PROMO', nombre: (d.nombre || '').trim(), veces: 0, monto: 0 };
      g.veces++; g.monto += d.monto || 0; grupos.set(k, g); }));
    return { desde, hasta, cantidadVentas: ventas.length, total, envios, totalSinEnvios: total - envios, totalLocal: total - totDel,
      totalDelivery: totDel, cantidadDelivery: del.length, ticketPromedio: ventas.length ? (total - envios) / ventas.length : 0,
      porMetodoPago: porMetodo(ventas), totalDescuentos: ventas.reduce((s, v) => s + (v.descuento || 0), 0),
      porDescuento: [...grupos.values()].sort((a, b) => b.monto - a.monto),
      productos: [...porClave.values()].sort((a, b) => b.unidades - a.unidades), ventas: ventas.map(ventaDTO),
      anuladas: D.anuladas.filter(a => a.jornada >= desde && a.jornada <= hasta),
      cancelacionesConEntregados: cancelacionesEntre(desde + 'T06:00:00', sumarDias(hasta, 1) + 'T06:00:00') };
  }
  function perteneceACajaAbierta(v) {
    if (!cajaAbierta()) return false;
    const a = inicioCaja();
    return a == null ? v.fecha === hoy() : momentoVenta(v) >= a;
  }
  function anularVenta(id, motivo) {
    const texto = (motivo || '').trim();
    if (texto.length < 3) throw negocio('Escribí el motivo de la anulación.');
    if (texto.length > 200) throw negocio('El motivo no puede superar los 200 caracteres.');
    const v = D.ventas.find(x => x.id === Number(id));
    if (!v) throw noEncontrado('Venta', id);
    if (!tieneRol('ADMIN') && !perteneceACajaAbierta(v)) throw negocio('Solo se pueden anular cobros de la caja abierta. Para uno anterior, pedíselo al admin.');
    const c = ventaDTO(v);
    D.anuladas.push({ id: nuevoId('anulada'), ventaId: v.id, pedidoId: c.pedidoId, fecha: v.fecha, hora: v.hora, jornada: v.jornada,
      total: v.total, metodoPago: v.metodoPago, nombreCliente: c.nombreCliente, tipoPedido: c.tipoPedido, mesa: c.mesa,
      motivo: texto, anuladaPor: USUARIO.nombre, anuladaEn: ahora() });
    const p = pedidoDeVenta(v);
    D.ventas = D.ventas.filter(x => x.id !== v.id);
    if (p) {
      p.ventaId = null;
      if (esComanda(p)) { p.entregadoEn = null; if (p.estado === 'ENTREGADO') p.estado = 'LISTO'; recalcularEstado(p, ahora()); }
      else if (p.estado === 'ENTREGADO') { p.estado = 'LISTO'; p.entregadoEn = null; }
    }
    avisar('pedidos');
    return null;
  }
  function corregirMetodo(id, nuevo) {
    if (!nuevo) throw negocio('Elegí el medio de pago correcto.');
    const v = D.ventas.find(x => x.id === Number(id));
    if (!v) throw noEncontrado('Venta', id);
    if (v.metodoPago === nuevo) return ventaDTO(v);
    if (!tieneRol('ADMIN') && !perteneceACajaAbierta(v)) throw negocio('Solo se pueden corregir cobros de la caja abierta. Para uno anterior, pedíselo al admin.');
    if (nuevo === 'TARJETA' && esDelivery(v)) throw negocio('En delivery no se cobra con tarjeta.');
    if (v.metodoPagoOriginal == null) v.metodoPagoOriginal = v.metodoPago;
    v.metodoPago = nuevo;
    if (nuevo === v.metodoPagoOriginal) { v.metodoPagoOriginal = null; v.corregidoPor = null; v.corregidoEn = null; }
    else { v.corregidoPor = USUARIO.nombre; v.corregidoEn = ahora(); }
    avisar('pedidos');
    return ventaDTO(v);
  }
  function registrarMovimiento(dto) {
    if (!cajaAbierta()) throw negocio('La caja está cerrada.');
    if (!dto || !dto.tipo || dto.tipo === 'FONDO') throw negocio('Elegí si es un retiro o un gasto.');
    const monto = montoDeCaja(dto.monto, 'El monto');
    if (!(monto > 0)) throw negocio('El monto tiene que ser mayor a cero.');
    const motivo = (dto.motivo || '').trim();
    if (motivo.length < 3) throw negocio('Escribí para qué es (por ejemplo: pago al repartidor).');
    if (motivo.length > 120) throw negocio('El detalle no puede superar los 120 caracteres.');
    const m = { id: nuevoId('mov'), fechaHora: ahora(), tipo: dto.tipo, monto, motivo, usuario: USUARIO.nombre, anuladoEn: null, anuladoPor: null, motivoAnulacion: null };
    D.movimientos.push(m);
    avisar('pedidos');
    return m;
  }
  function anularMovimiento(id, motivo) {
    const texto = (motivo || '').trim();
    if (texto.length < 3) throw negocio('Escribí el motivo de la anulación.');
    const m = D.movimientos.find(x => x.id === Number(id));
    if (!m) throw noEncontrado('Movimiento', id);
    if (m.tipo === 'FONDO') throw negocio('El cambio inicial no se anula.');
    if (m.anuladoEn) throw negocio('Ese movimiento ya estaba anulado.');
    if (!cajaAbierta()) throw negocio('La caja está cerrada.');
    if (inicioCaja() && m.fechaHora < inicioCaja()) throw negocio('Solo se pueden anular retiros y gastos de la caja abierta.');
    Object.assign(m, { anuladoEn: ahora(), anuladoPor: USUARIO.nombre, motivoAnulacion: texto });
    avisar('pedidos');
    return m;
  }

  // ---------- Reservas ----------
  const diaDeTrabajo = m => { const d = aDate(m); return d.getHours() < 6 ? sumarDias(fechaDe(d), -1) : fechaDe(d); };
  const reserva = id => { const r = D.reservas.find(x => x.id === Number(id)); if (!r) throw noEncontrado('Reserva', id); return r; };
  const esPasada = r => r.fecha && r.hora && diaDeTrabajo(r.fecha + 'T' + r.hora) < diaDeTrabajo(ahora());
  const reservaDTO = r => ({ id: r.id, nombreCliente: r.nombreCliente, fecha: r.fecha, hora: r.hora, cantidadPersonas: r.cantidadPersonas,
    telefono: r.telefono ?? null, aclaraciones: r.aclaraciones ?? null, estado: r.estado, noAsistio: !!r.noAsistio,
    cancelable: r.estado === 'CONFIRMADA' && !esPasada(r), creadaPor: r.creadaPor ?? null, pasada: esPasada(r) });
  const porHora = l => l.slice().sort((a, b) => a.hora.localeCompare(b.hora));
  const nocheAnterior = r => +r.hora.slice(0, 2) < 6;
  const delDia = dia => [...porHora(D.reservas.filter(r => r.fecha === dia && !nocheAnterior(r))),
    ...porHora(D.reservas.filter(r => r.fecha === sumarDias(dia, 1) && nocheAnterior(r)))];
  function validarReserva(dto) {
    if (!dto.nombreCliente || !String(dto.nombreCliente).trim()) throw negocio('El nombre es obligatorio');
    if (!dto.fecha || !dto.hora) throw negocio('Indicá la fecha y la hora');
    if (!(dto.cantidadPersonas >= 1)) throw negocio('La cantidad de personas tiene que ser al menos 1');
    const m = dto.fecha + 'T' + horaNorm(dto.hora), t = ahora();
    if (m < t) {
      if (dto.fecha === hoy() && +horaNorm(dto.hora).slice(0, 2) < 6 && new Date().getHours() >= 6) throw negocio('Para después de medianoche elegí la fecha del día siguiente.');
      throw negocio('No se pueden hacer reservas en una fecha u hora que ya pasó');
    }
    if (dto.fecha > sumarDias(hoy(), 90)) throw negocio('Se puede reservar hasta 90 días antes.');
    const max = cfg().maxPersonasReserva;
    if (max > 0 && dto.cantidadPersonas > max) throw negocio('El máximo por reserva es de ' + max + ' personas.');
  }
  function avisarSiRepetida(dto, idEditando) {
    const tel = String(dto.telefono || '').replace(/\D/g, '');
    if (tel.length < 6) return;
    const r = D.reservas.find(x => x.fecha === dto.fecha && x.estado === 'CONFIRMADA' && x.id !== idEditando && String(x.telefono || '').replace(/\D/g, '') === tel);
    if (r && !dto.igualSiRepetida) throw negocio('REPETIDA: Ya hay una reserva de ' + r.nombreCliente + ' para ese día a las ' + r.hora.slice(0, 5) + ' (' + r.cantidadPersonas + ' personas).');
  }
  function guardarReserva(r) { avisar('reservas'); return reservaDTO(r); }

  // ---------- Usuarios ----------
  function usuarioValido(u) {
    u = String(u || '').trim().toLowerCase();
    if (!u) throw negocio('Escribí el nombre de usuario.');
    if (!/^[a-z0-9._-]{3,30}$/.test(u)) throw negocio('El usuario va de 3 a 30 caracteres, sin espacios: letras, números, punto, guion o guion bajo.');
    return u;
  }
  function nombreValido(n) {
    n = String(n || '').trim().replace(/\s+/g, ' ');
    if (!n) throw negocio('Escribí el nombre.');
    if (n.length > 60) throw negocio('El nombre puede tener hasta 60 letras.');
    if (!/^[\p{L} '.-]+$/u.test(n) || n.replace(/[^\p{L}]/gu, '').length < 2) throw negocio('El nombre tiene que tener al menos 2 letras y solo letras.');
    return n;
  }
  function contrasenaValida(p) { if (!p || p.length < 8) throw negocio('La contraseña tiene que tener al menos 8 caracteres.'); return p; }
  const usuario = id => { const u = D.usuarios.find(x => x.id === Number(id)); if (!u) throw noEncontrado('Usuario', id); return u; };
  const adminsActivos = () => D.usuarios.filter(u => u.rol === 'ADMIN' && u.activo !== false).length;

  // ---------- Router ----------
  const rutas = [];
  const ruta = (metodo, patron, fn) => rutas.push({ metodo, re: new RegExp('^' + patron.replace(/\{(\w+)\}/g, '([^/]+)') + '$'), fn });

  ruta('GET', '/usuarios/inicio', () => ({ necesitaAdmin: false }));
  ruta('POST', '/usuarios/login', (m, q, b) => {
    const u = D.usuarios.find(x => x.usuario === String(b.usuario || '').trim().toLowerCase() && x.activo !== false);
    if (!u || !b.password) throw new ErrorApi(401, 'Usuario o contraseña incorrectos');
    return { token: 'demo.' + u.id + '.' + Date.now(), usuario: usuarioDTO(u) };
  });
  ruta('GET', '/usuarios/me', () => usuarioDTO(USUARIO));
  ruta('GET', '/usuarios/mozos', () => D.usuarios.filter(u => u.rol === 'MOZO' && u.activo !== false)
    .sort((a, b) => a.nombre.localeCompare(b.nombre)).map(u => ({ id: u.id, nombre: u.nombre, usuario: null, rol: u.rol, activo: true })));
  ruta('GET', '/usuarios', () => D.usuarios.map(usuarioDTO));
  ruta('GET', '/usuarios/{id}', m => usuarioDTO(usuario(m[1])));
  ruta('POST', '/usuarios', (m, q, b) => {
    const u = usuarioValido(b.usuario);
    const ex = D.usuarios.find(x => x.usuario === u);
    if (ex) throw negocio(ex.activo !== false ? 'Ya existe el usuario ' + u + '.' : 'El usuario ' + u + ' está desactivado. Reactivalo desde la lista en vez de crearlo de nuevo.');
    if (!b.password) throw negocio('La contraseña es obligatoria para crear un usuario.');
    contrasenaValida(b.password);
    const n = { id: nuevoId('usuario'), nombre: nombreValido(b.nombre), usuario: u, rol: b.rol, activo: true };
    D.usuarios.push(n);
    return [201, usuarioDTO(n)];
  });
  ruta('PUT', '/usuarios/{id}', (m, q, b) => {
    const e = usuario(m[1]), u = usuarioValido(b.usuario);
    if (D.usuarios.some(x => x.usuario === u && x.id !== e.id)) throw negocio('El usuario ' + u + ' ya lo usa otra persona.');
    if (e.rol === 'ADMIN' && b.rol !== 'ADMIN' && e.activo !== false && adminsActivos() <= 1) throw negocio('No se puede cambiar el rol del único administrador activo.');
    if (b.password) contrasenaValida(b.password);
    Object.assign(e, { nombre: nombreValido(b.nombre), usuario: u, rol: b.rol });
    return usuarioDTO(e);
  });
  ruta('PATCH', '/usuarios/{id}/reactivar', m => { const u = usuario(m[1]); u.activo = true; return usuarioDTO(u); });
  ruta('DELETE', '/usuarios/{id}', m => {
    const u = usuario(m[1]);
    if (u.activo === false) return null;
    if (u.rol === 'ADMIN' && adminsActivos() <= 1) throw negocio('No se puede desactivar el único administrador del sistema.');
    u.activo = false; return null;
  });

  // La demo no pide licencia: sin cartel de prueba.
  ruta('GET', '/licencia/estado', () => ({ estado: 'ACTIVA', puedeTrabajar: true, mensaje: 'Demo: no necesita licencia.', aviso: null,
    avisoGrave: false, codigoCompu: 'DEMO-DEMO-DEMO-DEMO', claveCargada: true, version: '2.1.0' }));
  ruta('GET', '/config/ingreso', () => { const c = cfg(); return { nombre: c.nombre || '', logoUrl: c.logoUrl || '', fondoLoginUrl: c.fondoLoginUrl || '',
    temaAccent: c.temaAccent || '', temaMode: c.temaMode || '', temaFondo: c.temaFondo || '', temaTarjeta: c.temaTarjeta || '', temaTexto: c.temaTexto || '' }; });
  ruta('GET', '/config', () => ({ ...cfg() }));
  ruta('PUT', '/config', (m, q, b) => {
    const nombre = String(b.nombre || '').trim();
    if (!nombre) throw negocio('El nombre del local es obligatorio.');
    if (nombre.length > 60) throw negocio('El nombre del local puede tener hasta 60 caracteres.');
    if (b.costoDelivery != null && b.costoDelivery < 0) throw negocio('El costo de envío no puede ser negativo.');
    ['temaAccent', 'temaFondo', 'temaTarjeta', 'temaTexto'].forEach(k => { if (b[k] && !/^#[0-9a-fA-F]{6}$/.test(b[k])) throw negocio('Los colores tienen que ser como #1A2B3C.'); });
    const a = cfg();
    const n = { ...b, id: 1, nombre, cierreCaja: a.cierreCaja, cajaAbierta: a.cajaAbierta };
    ['categoriasSinCocina', 'imprimirComandaCocina', 'etapaPendiente', 'etapaPreparacion', 'etapaListo'].forEach(k => { if (n[k] == null) n[k] = a[k]; });
    D.config = n;
    return { ...n };
  });
  ruta('PATCH', '/config/categorias-sin-cocina', (m, q, b) => {
    cfg().categoriasSinCocina = [...new Set((b || []).filter(Boolean).map(s => String(s).trim()).filter(Boolean))].join(',');
    return { ...cfg() };
  });

  ruta('GET', '/productos', () => D.productos.map(productoDTO));
  ruta('GET', '/productos/activos', () => D.productos.filter(p => p.activo !== false).map(productoDTO));
  ruta('GET', '/productos/categoria/{c}', m => D.productos.filter(p => p.activo !== false && p.categoria === decodeURIComponent(m[1])).map(productoDTO));
  ruta('GET', '/productos/buscar', (m, q) => D.productos.filter(p => p.nombre.toLowerCase().includes(String(q.nombre || '').toLowerCase())).map(productoDTO));
  ruta('GET', '/productos/{id}', m => { const p = producto(m[1]); if (!p) throw noEncontrado('Producto', m[1]); return productoDTO(p); });
  function validarProducto(b, id) {
    if (!b.nombre || !String(b.nombre).trim()) throw negocio('El nombre es obligatorio');
    if (!(b.precio > 0)) throw negocio('El precio tiene que ser mayor a cero');
    if (b.precio % 1 !== 0) throw negocio('El precio va en pesos enteros, sin centavos.');
    if (!b.categoria) throw negocio('La categoría es obligatoria');
    if (D.productos.some(p => p.id !== id && p.categoria === b.categoria && p.nombre.toLowerCase() === String(b.nombre).trim().toLowerCase()))
      throw negocio('Ya existe un producto llamado "' + String(b.nombre).trim() + '" en la categoría ' + b.categoria + '.');
    let variantes = null;
    if (b.variantes && String(b.variantes).trim()) {
      let l; try { l = JSON.parse(b.variantes); } catch (e) { throw negocio('Las variantes del producto no tienen un formato válido.'); }
      l = l.filter(v => v && String(v.nombre || '').trim()).map(v => {
        const p = Number(v.precio);
        if (!(p > 0)) throw negocio('La variante "' + v.nombre + '" necesita un precio válido.');
        return { nombre: String(v.nombre).trim(), precio: p };
      });
      variantes = l.length ? JSON.stringify(l) : null;
    }
    return variantes;
  }
  ruta('POST', '/productos', (m, q, b) => {
    const variantes = validarProducto(b, null);
    const p = { id: nuevoId('producto'), nombre: String(b.nombre).trim(), descripcion: b.descripcion || '', precio: b.precio, costo: b.costo ?? null,
      precioEntera: b.precioEntera ?? null, variantes, activo: b.activo !== false, imagenUrl: b.imagenUrl || null, categoria: b.categoria };
    D.productos.push(p);
    return [201, productoDTO(p)];
  });
  ruta('PUT', '/productos/{id}', (m, q, b) => {
    const p = producto(m[1]); if (!p) throw noEncontrado('Producto', m[1]);
    const variantes = validarProducto(b, p.id);
    Object.assign(p, { nombre: String(b.nombre).trim(), descripcion: b.descripcion, precio: b.precio, costo: b.costo ?? null,
      precioEntera: b.precioEntera ?? null, variantes, categoria: b.categoria });
    if (b.activo != null) p.activo = b.activo;
    if (b.imagenUrl != null) p.imagenUrl = b.imagenUrl || null;
    return productoDTO(p);
  });
  ruta('PATCH', '/productos/categoria', (m, q) => {
    const de = String(q.de || '').trim(), a = String(q.a || '').trim();
    if (!de) throw negocio('Falta la categoría a renombrar.');
    if (a.length < 2) throw negocio('El nombre nuevo tiene que tener al menos 2 letras.');
    const platos = D.productos.filter(p => p.categoria === de);
    if (!platos.length) throw negocio('No hay platos en la categoría ' + de + '.');
    if (de !== a && D.productos.some(p => p.categoria && p.categoria !== de && normalizar(p.categoria) === normalizar(a))) throw negocio('Ya existe la categoría ' + a + '. Elegí otro nombre.');
    platos.forEach(p => { p.categoria = a; });
    const sin = cfg().categoriasSinCocina;
    if (sin && leerLista(sin).has(normalizar(de))) cfg().categoriasSinCocina = sin.split(',').map(s => s.trim()).filter(Boolean).map(s => normalizar(s) === normalizar(de) ? a : s).join(',');
    return { categoria: a, platos: platos.length };
  });
  ruta('PATCH', '/productos/{id}/toggle', m => { const p = producto(m[1]); if (!p) throw noEncontrado('Producto', m[1]); p.activo = p.activo === false; return productoDTO(p); });
  ruta('DELETE', '/productos/{id}', m => {
    const id = Number(m[1]);
    if (!producto(id)) throw noEncontrado('Producto', id);
    if (D.pedidos.some(p => p.detalles.some(d => d.productoId === id))) throw negocio('Este plato ya se pidió alguna vez, así que no se puede borrar sin perder el historial.');
    D.productos = D.productos.filter(p => p.id !== id);
    return null;
  });

  ruta('GET', '/promociones', () => D.promos.filter(p => !p.eliminada).sort((a, b) => a.id - b.id).map(promoDTO));
  function copiarPromo(d, p) {
    if (!d.nombre || !String(d.nombre).trim()) throw negocio('Escribí el nombre de la promoción.');
    if (d.tipo !== 'COMBO' && d.productoId == null && !(d.categoria || '').trim()) throw negocio('Elegí un plato o una categoría para la promoción.');
    if (d.tipo === 'PORCENTAJE' && !(d.porcentaje > 0 && d.porcentaje < 100)) throw negocio('El porcentaje tiene que estar entre 1 y 99.');
    if (d.tipo === 'LLEVA_PAGA' && !(d.paga >= 1 && d.lleva > d.paga && d.lleva <= 20)) throw negocio('El cliente tiene que llevar más de lo que paga (por ejemplo, lleva 2 y paga 1).');
    if (d.tipo === 'COMBO' && !(d.comboProductos && d.comboProductos.length >= 2)) throw negocio('Un combo necesita al menos dos platos.');
    if (d.tipo === 'COMBO' && !(d.comboPrecio > 0)) throw negocio('Poné el precio del combo.');
    const porPlato = d.productoId != null;
    Object.assign(p, { nombre: String(d.nombre).trim(), tipo: d.tipo, productoId: d.tipo === 'COMBO' ? null : (d.productoId ?? null),
      categoria: d.tipo === 'COMBO' || porPlato ? null : (d.categoria || '').trim() || null,
      porcentaje: d.tipo === 'PORCENTAJE' ? d.porcentaje : null, lleva: d.tipo === 'LLEVA_PAGA' ? d.lleva : null,
      paga: d.tipo === 'LLEVA_PAGA' ? d.paga : null, comboProductos: d.tipo === 'COMBO' ? d.comboProductos.map(Number) : [],
      comboPrecio: d.tipo === 'COMBO' ? d.comboPrecio : null,
      dias: !d.dias || !d.dias.length || d.dias.length === 7 ? [] : [...new Set(d.dias)].sort(),
      desde: d.desde || null, hasta: d.hasta || null, fechaDesde: d.fechaDesde || null, fechaHasta: d.fechaHasta || null,
      paraSalon: d.paraSalon !== false, paraRetiro: d.paraRetiro !== false, paraDelivery: d.paraDelivery !== false });
    if (d.activa != null) p.activa = d.activa;
  }
  ruta('POST', '/promociones', (m, q, b) => { const p = { id: nuevoId('promo'), activa: true, eliminada: false }; copiarPromo(b, p); D.promos.push(p); return promoDTO(p); });
  const promo = id => { const p = D.promos.find(x => x.id === Number(id) && !x.eliminada); if (!p) throw noEncontrado('Promoción', id); return p; };
  ruta('PUT', '/promociones/{id}', (m, q, b) => { const p = promo(m[1]); copiarPromo(b, p); return promoDTO(p); });
  ruta('PATCH', '/promociones/{id}/activa', (m, q, b) => { const p = promo(m[1]); p.activa = b && b.activa === true; return promoDTO(p); });
  ruta('DELETE', '/promociones/{id}', m => { const p = promo(m[1]); p.eliminada = true; p.activa = false; return null; });
  ruta('POST', '/promociones/calcular', (m, q, b) => calcularPromosDTO(b || {}));

  ruta('GET', '/pedidos', () => filtrarSegunRol(D.pedidos).map(pedidoDTO));
  ruta('GET', '/pedidos/activos', () => filtrarSegunRol(activos()).map(pedidoDTO));
  ruta('GET', '/pedidos/mesas-ocupadas', mesasOcupadas);
  ruta('GET', '/pedidos/entregados-desde-cierre', () => {
    const desde = inicioCaja() || hoy() + 'T00:00:00';
    return filtrarSegunRol(D.pedidos.filter(p => p.estado === 'ENTREGADO' && p.entregadoEn && p.entregadoEn >= desde)
      .sort((a, b) => b.entregadoEn.localeCompare(a.entregadoEn))).map(pedidoDTO);
  });
  ruta('GET', '/pedidos/estado/{e}', m => {
    const e = m[1];
    let l;
    if (e === 'CANCELADO') { const lim = sumarHoras(ahora(), -24); l = D.pedidos.filter(p => p.estado === e && p.modificadoEn && p.modificadoEn > lim); }
    else l = tieneRol('COCINA') ? [] : D.pedidos.filter(p => p.estado === e);
    return filtrarSegunRol(l).map(pedidoDTO);
  });
  ruta('GET', '/pedidos/fecha', (m, q) => filtrarSegunRol(D.pedidos.filter(p => p.fecha === q.fecha)).map(pedidoDTO));
  ruta('GET', '/pedidos/{id}', m => { const p = pedido(m[1]); if (!filtrarSegunRol([p]).length) throw noEncontrado('Pedido', m[1]); return pedidoDTO(p); });
  ruta('POST', '/pedidos', (m, q, b) => [201, crearPedido(b)]);
  ruta('PATCH', '/pedidos/{id}/estado', (m, q) => cambiarEstado(m[1], q.estado));
  ruta('PATCH', '/pedidos/{id}/cancelar', (m, q, b) => cancelarPedido(m[1], b && b.motivo));
  ruta('POST', '/pedidos/{id}/juntar', (m, q) => juntar(m[1], q.mesa));
  ruta('POST', '/pedidos/{id}/detalles', (m, q, b) => agregarDetalle(m[1], b));
  ruta('DELETE', '/pedidos/{id}/detalles/{d}', m => eliminarDetalle(m[1], m[2]));
  ruta('PATCH', '/pedidos/{id}/detalles/{d}/cantidad', (m, q) => cambiarCantidad(m[1], m[2], parseInt(q.cantidad, 10)));
  ruta('PATCH', '/pedidos/{id}/detalles/{d}/estado', (m, q) => cambiarEstadoTarjeta(m[1], m[2], q.estado));
  ruta('PATCH', '/pedidos/{id}/detalles/{d}/cancelar', m => cancelarTarjeta(m[1], m[2]));
  ruta('PATCH', '/pedidos/{id}/datos-cliente', (m, q, b) => datosCliente(m[1], b || {}));
  ruta('PATCH', '/pedidos/{id}/descuento', (m, q, b) => aplicarDescuento(m[1], b || {}));
  ruta('DELETE', '/pedidos/{id}/descuento', m => quitarDescuento(m[1]));

  ruta('GET', '/ventas/hoy', () => D.ventas.filter(v => v.jornada === jornadaActual()).map(ventaDTO));
  ruta('GET', '/ventas/fecha', (m, q) => D.ventas.filter(v => v.jornada === q.fecha).map(ventaDTO));
  ruta('GET', '/ventas/desde-cierre', () => { const i = inicioCaja(); return (i ? ventasDesde(i) : D.ventas.filter(v => v.jornada === hoy())).map(ventaDTO); });
  ruta('GET', '/ventas/total-desde-cierre', () => { const i = inicioCaja(); return (i ? ventasDesde(i) : D.ventas.filter(v => v.jornada === hoy())).reduce((s, v) => s + v.total, 0); });
  ruta('GET', '/ventas/sesiones-hoy', (m, q) => sesionesDe(q.fecha || jornadaActual()));
  ruta('GET', '/ventas/caja-actual', cajaActual);
  ruta('GET', '/ventas/cajas-cerradas', (m, q) => cajasCerradas(q));
  ruta('GET', '/ventas/informe', (m, q) => informe(q.desde, q.hasta));
  ruta('GET', '/ventas/caja', estadoCaja);
  ruta('POST', '/ventas/cerrar-caja', (m, q, b) => cerrarCaja(b));
  ruta('POST', '/ventas/abrir-caja', (m, q, b) => abrirCaja(b));
  ruta('POST', '/ventas/movimientos', (m, q, b) => [201, registrarMovimiento(b)]);
  ruta('PATCH', '/ventas/movimientos/{id}/anular', (m, q, b) => anularMovimiento(m[1], b && b.motivo));
  ruta('GET', '/ventas/{id}', m => { const v = D.ventas.find(x => x.id === Number(m[1])); if (!v) throw noEncontrado('Venta', m[1]); return ventaDTO(v); });
  ruta('POST', '/ventas', (m, q, b) => [201, registrarVenta(b)]);
  ruta('PATCH', '/ventas/{id}/metodo-pago', (m, q) => corregirMetodo(m[1], q.metodoPago));
  ruta('POST', '/ventas/{id}/anular', (m, q, b) => anularVenta(m[1], b && b.motivo));

  ruta('GET', '/reservas', () => D.reservas.map(reservaDTO));
  ruta('GET', '/reservas/hoy', () => delDia(diaDeTrabajo(ahora())).map(reservaDTO));
  ruta('GET', '/reservas/proximas', (m, q) => {
    const desde = diaDeTrabajo(ahora()), hasta = sumarDias(desde, Math.max(Number(q.dias ?? 7), 0) + 1);
    return D.reservas.filter(r => r.estado === 'CONFIRMADA' && r.fecha >= desde && r.fecha <= hasta)
      .sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora)).map(reservaDTO);
  });
  ruta('GET', '/reservas/desde-id', (m, q) => D.reservas.filter(r => r.id > Number(q.id)).sort((a, b) => a.id - b.id).map(reservaDTO));
  ruta('GET', '/reservas/buscar', (m, q) => {
    const t = String(q.q || '').trim().toLowerCase();
    if (t.length < 2) throw negocio('Escribí al menos 2 letras o números para buscar.');
    const dig = t.replace(/\D/g, ''), lim = sumarDias(hoy(), -30);
    return D.reservas.filter(r => r.fecha >= lim && ((r.nombreCliente || '').toLowerCase().includes(t)
      || (dig.length >= 3 && String(r.telefono || '').replace(/\D/g, '').includes(dig))))
      .sort((a, b) => (a.fecha + a.hora).localeCompare(b.fecha + b.hora)).slice(0, 50).map(reservaDTO);
  });
  ruta('GET', '/reservas/fecha', (m, q) => delDia(q.fecha).map(reservaDTO));
  ruta('GET', '/reservas/{id}', m => reservaDTO(reserva(m[1])));
  ruta('POST', '/reservas', (m, q, b) => {
    validarReserva(b); avisarSiRepetida(b, null);
    const r = { id: nuevoId('reserva'), nombreCliente: String(b.nombreCliente).trim(), fecha: b.fecha, hora: horaNorm(b.hora),
      cantidadPersonas: b.cantidadPersonas, telefono: b.telefono || null, aclaraciones: b.aclaraciones || null, estado: 'CONFIRMADA', noAsistio: false, creadaPor: USUARIO.usuario };
    D.reservas.push(r);
    return [201, guardarReserva(r)];
  });
  ruta('PUT', '/reservas/{id}', (m, q, b) => {
    const r = reserva(m[1]);
    if (r.estado !== 'CONFIRMADA') throw negocio('Solo se pueden editar reservas confirmadas.');
    if (b.fecha !== r.fecha || horaNorm(b.hora) !== r.hora || b.cantidadPersonas !== r.cantidadPersonas) { validarReserva(b); avisarSiRepetida(b, r.id); }
    Object.assign(r, { nombreCliente: String(b.nombreCliente).trim(), fecha: b.fecha, hora: horaNorm(b.hora), cantidadPersonas: b.cantidadPersonas,
      telefono: b.telefono || null, aclaraciones: b.aclaraciones || null });
    return guardarReserva(r);
  });
  ruta('PATCH', '/reservas/{id}/cancelar', m => {
    const r = reserva(m[1]);
    if (r.estado === 'CANCELADA') throw negocio('La reserva ya está cancelada');
    if (r.estado === 'COMPLETADA') throw negocio('No se puede cancelar una reserva de un cliente que ya llegó');
    r.estado = 'CANCELADA'; return guardarReserva(r);
  });
  ruta('PATCH', '/reservas/{id}/completar', m => {
    const r = reserva(m[1]);
    if (r.estado !== 'CONFIRMADA') throw negocio('Solo se puede marcar la llegada de una reserva confirmada');
    r.estado = 'COMPLETADA'; return guardarReserva(r);
  });
  ruta('PATCH', '/reservas/{id}/no-asistio', m => {
    const r = reserva(m[1]);
    if (r.estado !== 'CONFIRMADA') throw negocio('Solo se puede marcar "no vino" en una reserva confirmada');
    r.estado = 'CANCELADA'; r.noAsistio = true; return guardarReserva(r);
  });

  const SIN_SESION = ['/usuarios/inicio', '/usuarios/login', '/usuarios/primer-admin', '/config/ingreso'];

  async function atender(metodo, ruta_, query, body, headers) {
    cargar();
    USUARIO = null;
    const auth = headers.get('Authorization') || '';
    const m = /^Bearer demo\.(\d+)\./.exec(auth);
    if (m) USUARIO = D.usuarios.find(u => u.id === Number(m[1]) && u.activo !== false) || null;
    if (!SIN_SESION.includes(ruta_) && !USUARIO) throw new ErrorApi(401, 'Sesión no válida');
    if (ruta_ === '/fotos' && metodo === 'POST') {
      const archivo = body && body.get && body.get('archivo');
      if (!archivo) throw negocio('Falta la foto.');
      const url = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(archivo); });
      return [201, { url }];
    }
    for (const r of rutas) {
      if (r.metodo !== metodo) continue;
      const mm = r.re.exec(ruta_);
      if (!mm) continue;
      const antes = JSON.stringify(D);
      try {
        const out = r.fn(mm, query, body);
        if (metodo !== 'GET') guardar();
        return out;
      } catch (e) {
        D = JSON.parse(antes); // como una transacción: si falla, no queda nada a medias
        throw e;
      }
    }
    throw new ErrorApi(404, 'No existe la ruta ' + ruta_);
  }

  // ---------- fetch: las llamadas a /api las atiende la demo ----------
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = async function (entrada, opciones = {}) {
    const url = new URL(typeof entrada === 'string' ? entrada : entrada.url, location.href);
    const i = url.pathname.indexOf('/api/');
    if (url.origin !== location.origin || i < 0) return fetchOriginal(entrada, opciones);
    const ruta_ = url.pathname.slice(i + 4).replace(/\/$/, '');
    const metodo = (opciones.method || 'GET').toUpperCase();
    const headers = new Headers(opciones.headers || {});
    let body = opciones.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
    const query = Object.fromEntries(url.searchParams);
    await new Promise(r => setTimeout(r, 40 + Math.random() * 80));
    let status = 200, data;
    try {
      const out = await atender(metodo, ruta_, query, body, headers);
      if (Array.isArray(out) && out.length === 2 && typeof out[0] === 'number' && typeof out[1] === 'object') { status = out[0]; data = out[1]; }
      else data = out;
    } catch (e) {
      if (!(e instanceof ErrorApi)) { console.error('[demo]', e); e = new ErrorApi(500, 'Error interno de la demo'); }
      const err = { timestamp: ahora(), status: e.status, error: e.status === 404 ? 'No encontrado' : e.status === 401 ? 'No autorizado' : 'Solicitud incorrecta', message: e.message };
      return new Response(JSON.stringify(err), { status: e.status, headers: { 'Content-Type': 'application/json' } });
    }
    if (data === null || data === undefined) return new Response(null, { status: status === 200 ? 204 : status });
    return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  };

  // ---------- Datos de ejemplo ----------
  function sembrar() {
    const S = { version: VERSION_DATOS, sembradoEl: hoy(), seq: {}, pedidos: [], ventas: [], movimientos: [], cierres: [], anuladas: [], reservas: [] };
    D = S;
    const F = n => 'fotos/' + n;
    S.config = { id: 1, nombre: 'La Cervecería', dir: 'Centenario 1212', tel: '3447 123456', wa: '3447123456', costoDelivery: 1500,
      pagosAceptados: 'EFECTIVO,TARJETA,TRANSFERENCIA', maxPersonasReserva: 20, categoriasSinCocina: 'Bebidas',
      imprimirComandaCocina: false, etapaPendiente: true, etapaPreparacion: true, etapaListo: true,
      logoUrl: F('logo.png'), fondoLoginUrl: F('fondo.jpg'), temaAccent: '#de0c0c', temaMode: 'dark',
      temaFondo: '', temaTarjeta: '', temaTexto: '', cierreCaja: null, cajaAbierta: true };
    const V = l => JSON.stringify(l.map(([nombre, precio]) => ({ nombre, precio })));
    S.productos = [
      [1, 'Milanesa con puré', 'Milanesa de carne con puré de papas casero.', 18000, null, 'Platos', 'milanesa.jpg'],
      [2, 'Coca-Cola chica', '', 2500, null, 'Bebidas', 'coca.jpg'],
      [3, 'Picada de la casa', 'Aceitunas, milanesa, papas, chorizo y queso.', 25000, null, 'Picadas', 'picada-casa.jpg'],
      [4, 'Picada loca', 'Degustación de papas, milanesa, bombas de papa y croquetas.', 27000, null, 'Picadas', 'picada-loca.jpg'],
      [5, 'Bife de cerdo', 'Con guarnición a elección.[acomp:custom][acomp-ops:Papas fritas, Puré, Ensalada]', 20000, null, 'Platos', 'bife.jpg'],
      [6, 'Patitas de pollo', '[acomp:custom][acomp-ops:Papas fritas, Puré, Ensalada]', 6000, V([['Chica', 6000], ['Grande', 11000]]), 'Platos', 'patitas.jpg'],
      [7, 'Pizza muzzarella', 'Salsa de tomate, muzzarella y aceitunas.', 11000, V([['Media', 11000], ['Entera', 20000]]), 'Pizzas', 'pizza.jpg'],
      [8, 'Papas fritas', '', 5000, V([['Chica', 5000], ['Grande', 10000]]), 'Platos', 'papas.jpg'],
      [9, 'Cerveza tirada', 'Rubia, roja o negra.', 4500, V([['Pinta', 4500], ['Litro', 8000]]), 'Bebidas', null],
      [10, 'Agua mineral', '', 2000, null, 'Bebidas', null],
      [11, 'Flan casero', 'Con dulce de leche.', 5500, null, 'Postres', null]
    ].map(([id, nombre, descripcion, precio, variantes, categoria, foto]) => ({ id, nombre, descripcion, precio, costo: null, precioEntera: null,
      variantes, activo: true, imagenUrl: foto ? F(foto) : null, categoria }));
    S.seq.producto = 11;
    S.usuarios = [
      { id: 1, nombre: 'Laura', usuario: 'admin', rol: 'ADMIN', activo: true },
      { id: 2, nombre: 'Martín', usuario: 'cajero', rol: 'CAJERO', activo: true },
      { id: 3, nombre: 'Ezequiel', usuario: 'cocina', rol: 'COCINA', activo: true },
      { id: 4, nombre: 'Juan', usuario: 'mozo', rol: 'MOZO', activo: true },
      { id: 5, nombre: 'Lucía', usuario: 'lucia', rol: 'MOZO', activo: true }
    ];
    S.seq.usuario = 5;
    S.promos = [
      { id: 1, nombre: 'Happy hour cerveza', tipo: 'PORCENTAJE', activa: true, eliminada: false, productoId: 9, porcentaje: 20, dias: [],
        desde: '18:00:00', hasta: '21:00:00', paraSalon: true, paraRetiro: true, paraDelivery: false, comboProductos: [] },
      { id: 2, nombre: '2x1 en papas fritas', tipo: 'LLEVA_PAGA', activa: true, eliminada: false, productoId: 8, lleva: 2, paga: 1,
        dias: [2, 3, 4], paraSalon: true, paraRetiro: true, paraDelivery: true, comboProductos: [] },
      { id: 3, nombre: 'Combo pizza + 2 pintas', tipo: 'COMBO', activa: false, eliminada: false, comboProductos: [7, 9, 9], comboPrecio: 24000,
        dias: [5, 6], paraSalon: true, paraRetiro: true, paraDelivery: true }
    ];
    S.seq.promo = 3;

    const ahoraD = new Date();
    const mom = (diasAtras, h, m) => { const d = new Date(ahoraD); d.setDate(d.getDate() - diasAtras); d.setHours(h, m, Math.floor(Math.random() * 60), 0); return d; };
    const usr = id => S.usuarios.find(u => u.id === id);
    let rnd = 7;
    const azar = n => { rnd = (rnd * 9301 + 49297) % 233280; return Math.floor(rnd / 233280 * n); };
    const opcion = p => {
      const vs = leerVariantes(p);
      let v = vs.length ? vs[azar(vs.length)].nombre : null;
      const m = /\[acomp-ops:([^\]]*)\]/.exec(p.descripcion || '');
      if (m) { const ops = m[1].split(',').map(s => s.trim()); const a = ops[azar(ops.length)]; v = v ? v + ' · ' + a : a; }
      return v;
    };
    function armar(tipo, cuando, opts, items) {
      const t = momentoDe(cuando);
      const quien = usr(opts.creador || 2);
      const p = { id: nuevoId('pedido'), fecha: fechaDe(cuando), hora: horaDe(cuando), estado: 'PENDIENTE', tipo, creadoPorUsuarioId: quien.id,
        creadoPorNombre: quien.nombre, nombreCliente: opts.nombre || null, telefonoCliente: opts.tel || null, direccionEntrega: opts.dir || null,
        horarioEntrega: null, mesa: opts.mesa || null, metodoPagoPreferido: opts.pago || null, porTarjetas: opts.mesa ? true : null,
        mozoId: opts.mozo || null, mozoNombre: opts.mozo ? usr(opts.mozo).nombre : null, detalles: [], costoEnvio: tipo === 'DELIVERY' ? 1500 : 0 };
      items.forEach(([pid, cant, estado, variante]) => {
        const pr = producto(pid), v = variante !== undefined ? variante : opcion(pr);
        const d = nuevoDetalle(pr, v, precioDe(pr, v), cant);
        if (p.porTarjetas) { d.vaACocina = vaACocina(pr.categoria, S.config.categoriasSinCocina); d.estado = estado || 'ENTREGADO'; d.creadoEn = t; d.estadoEn = t; }
        p.detalles.push(d);
      });
      recalcularTotal(p);
      D.pedidos.push(p);
      return p;
    }
    function cobrar(p, metodo, cuando, cajero, jornada) {
      const v = { id: nuevoId('venta'), fecha: fechaDe(cuando), hora: horaDe(cuando), jornada, total: p.total,
        descuento: (p.descuentoPromos || 0) > 0 ? p.descuentoPromos : null,
        descuentosDetalle: p.descuentosDetalle ? p.descuentosDetalle.map(x => ({ tipo: 'PROMO', nombre: x.nombre, monto: x.monto })) : null,
        metodoPago: metodo, pedidoId: p.id, cobradoPor: usr(cajero || 2).nombre };
      D.ventas.push(v);
      p.ventaId = v.id; p.estado = 'ENTREGADO'; p.entregadoEn = momentoDe(cuando);
      if (p.porTarjetas) p.detalles.forEach(d => { if (!cancelada(d)) d.estado = 'ENTREGADO'; });
    }
    const platosAzar = () => {
      const n = 1 + azar(3), l = [];
      for (let i = 0; i < n; i++) l.push([[1, 3, 4, 5, 6, 7, 8, 11][azar(8)], 1 + azar(2)]);
      l.push([[2, 9, 9, 10][azar(4)], 1 + azar(3)]);
      return l;
    };
    const metodos = ['EFECTIVO', 'EFECTIVO', 'TARJETA', 'TRANSFERENCIA'];
    const clientes = ['Marcos', 'Ana López', 'Diego', 'Flor', 'Pablo R.', 'Caro', 'Gustavo', 'Vale'];
    // Cajas de los días anteriores (para Ventas, Informe y el historial de cajas).
    for (let dia = 6; dia >= 1; dia--) {
      const ap = mom(dia, 19, 0 + azar(20)), jornada = fechaDe(ap);
      D.movimientos.push({ id: nuevoId('mov'), fechaHora: momentoDe(ap), tipo: 'FONDO', monto: 15000, motivo: 'Cambio inicial', usuario: 'Martín', anuladoEn: null, anuladoPor: null, motivoAnulacion: null });
      const n = 7 + azar(7);
      for (let i = 0; i < n; i++) {
        const c = new Date(ap.getTime() + (20 + i * 22 + azar(15)) * 60e3);
        const r = azar(10);
        const tipo = r < 6 ? 'LOCAL' : r < 8 ? 'RETIRO' : 'DELIVERY';
        const mozo = [4, 5][azar(2)];
        const p = armar(tipo, c, tipo === 'LOCAL' ? { mesa: String(1 + azar(12)), mozo, creador: mozo }
          : { nombre: clientes[azar(clientes.length)], tel: '3447 ' + (400000 + azar(99999)), dir: tipo === 'DELIVERY' ? 'San Martín ' + (100 + azar(900)) : null }, platosAzar());
        cobrar(p, tipo === 'DELIVERY' ? ['EFECTIVO', 'TRANSFERENCIA'][azar(2)] : metodos[azar(4)], new Date(c.getTime() + 50 * 60e3), 2, jornada);
      }
      const cierre = new Date(ap.getTime() + (n * 22 + 120) * 60e3);
      if (azar(2)) D.movimientos.push({ id: nuevoId('mov'), fechaHora: momentoDe(new Date(ap.getTime() + 90 * 60e3)), tipo: 'GASTO', monto: 2000 + azar(4) * 1000, motivo: ['Hielo', 'Pago al repartidor', 'Servilletas'][azar(3)], usuario: 'Martín', anuladoEn: null, anuladoPor: null, motivoAnulacion: null });
      const desde = momentoDe(ap), hasta = momentoDe(cierre);
      const ventas = D.ventas.filter(v => momentoVenta(v) >= desde && momentoVenta(v) < hasta);
      const a = arqueo(ventas, movsEntre(desde, hasta));
      const dif = [0, 0, -500, 0, 200][azar(5)];
      D.cierres.push({ id: nuevoId('cierre'), fechaApertura: desde, fechaCierre: hasta, totalVentas: ventas.reduce((s, v) => s + v.total, 0),
        cantidadVentas: ventas.length, efectivoEsperado: a.efectivoEsperado, efectivoContado: a.efectivoEsperado + dif, diferencia: dif, cerradaPor: 'Martín' });
    }
    // Caja de hoy, abierta hace un par de horas.
    const apHoy = new Date(ahoraD.getTime() - 150 * 60e3), jHoy = fechaDe(apHoy), hace = min => new Date(ahoraD.getTime() - min * 60e3);
    S.config.cierreCaja = momentoDe(apHoy);
    D.movimientos.push({ id: nuevoId('mov'), fechaHora: momentoDe(apHoy), tipo: 'FONDO', monto: 15000, motivo: 'Cambio inicial', usuario: 'Martín', anuladoEn: null, anuladoPor: null, motivoAnulacion: null });
    D.movimientos.push({ id: nuevoId('mov'), fechaHora: momentoDe(hace(100)), tipo: 'GASTO', monto: 3000, motivo: 'Hielo', usuario: 'Martín', anuladoEn: null, anuladoPor: null, motivoAnulacion: null });
    cobrar(armar('LOCAL', hace(130), { mesa: '2', mozo: 4, creador: 4 }, [[3, 1], [9, 3, null, 'Pinta']]), 'EFECTIVO', hace(85), 2, jHoy);
    cobrar(armar('RETIRO', hace(110), { nombre: 'Marcos', tel: '3447 556677', pago: 'TRANSFERENCIA' }, [[7, 1, null, 'Entera'], [2, 2]]), 'TRANSFERENCIA', hace(90), 2, jHoy);
    cobrar(armar('DELIVERY', hace(95), { nombre: 'Ana López', tel: '3447 112233', dir: 'Rivadavia 540', pago: 'EFECTIVO' }, [[1, 2], [10, 2]]), 'EFECTIVO', hace(55), 2, jHoy);
    cobrar(armar('LOCAL', hace(80), { mesa: '7', mozo: 5, creador: 5 }, [[5, 2, null, 'Puré'], [9, 2, null, 'Litro']]), 'TARJETA', hace(30), 2, jHoy);
    // Lo que está en curso ahora.
    const m3 = armar('LOCAL', hace(40), { mesa: '3', mozo: 4, creador: 4 }, [[4, 1, 'LISTO'], [9, 2, 'ENTREGADO', 'Pinta'], [1, 1, 'PREPARACION']]);
    recalcularEstado(m3, ahora());
    const m5 = armar('LOCAL', hace(8), { mesa: '5', mozo: 5, creador: 5 }, [[7, 1, 'PENDIENTE', 'Entera'], [2, 2, 'PENDIENTE'], [8, 1, 'PENDIENTE', 'Grande']]);
    recalcularEstado(m5, ahora());
    const ret = armar('RETIRO', hace(25), { nombre: 'Carla', tel: '3447 667788', pago: 'EFECTIVO' }, [[5, 1, null, 'Papas fritas']]);
    ret.estado = 'LISTO';
    const del = armar('DELIVERY', hace(15), { nombre: 'Martina Gómez', tel: '3447 998877', dir: 'San Martín 845', pago: 'TRANSFERENCIA' }, [[6, 1, null, 'Grande · Papas fritas'], [11, 2, null, null]]);
    del.estado = 'PREPARACION';
    // Reservas.
    const res = (dias, hora, nombre, pers, tel, acl, estado) => D.reservas.push({ id: nuevoId('reserva'), nombreCliente: nombre, fecha: sumarDias(hoy(), dias),
      hora, cantidadPersonas: pers, telefono: tel, aclaraciones: acl || null, estado: estado || 'CONFIRMADA', noAsistio: false, creadaPor: 'cajero' });
    res(-2, '21:00:00', 'Gonzalo', 4, '3447 334455', null, 'COMPLETADA');
    res(0, '21:30:00', 'Familia Pérez', 6, '3447 445566', 'Con una silla para bebé');
    res(0, '22:00:00', 'Nico', 2, '3447 221100', null);
    res(1, '21:00:00', 'Sofía M.', 4, '3447 778899', null);
    res(3, '20:30:00', 'Cumpleaños de Vale', 12, '3447 101010', 'Traen torta');
    return S;
  }

  cargar();
  guardar();
  window.GGDemo = { reiniciar() { localStorage.removeItem(CLAVE); try { sessionStorage.clear(); } catch (e) {} location.reload(); } };
})();
