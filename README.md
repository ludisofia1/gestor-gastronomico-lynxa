# Gestor Gastronómico LYNXA (versión 2.0)

Sistema de gestión para bares y restaurantes que se instala en la computadora del local y funciona por red local, sin depender de internet. Es la evolución de mi proyecto final de la Tecnicatura Universitaria en Programación (UTN FRCU, 2026).

Desarrollado por Sofia Ludi. Es un producto comercial de LYNXA Sistemas, por eso el código del servidor no está publicado.

## Probalo

**[Abrir la demo](https://ludisofia1.github.io/gestor-gastronomico-lynxa/demo/)**

Es la interfaz real del sistema con datos de prueba. Como en GitHub Pages no corre el servidor Java, la carpeta `demo/` incluye un archivo (`demo-backend.js`) que atiende las mismas rutas de la API dentro del navegador, con las mismas reglas de negocio. Se entra con un botón por rol (administrador, cajero, cocina o mozo). Abriendo dos pestañas con roles distintos, por ejemplo Mozo y Cocina, se ve cómo los pedidos pasan de un puesto al otro.

## Capturas

**Pedidos activos:** mesas, delivery y retiro en un solo tablero, con el estado de cada pedido (en preparación, listo, entregado) y el mozo a cargo de cada mesa.

![Pedidos activos](docs/img/pedidos-activos.jpg)

**Nuevo pedido:** carta por categorías, datos del cliente, tipo de entrega, método de pago y horario.

![Nuevo pedido](docs/img/nuevo-pedido.jpg)

**Gestor de menú:** categorías, platos, precios y promociones, editables desde el panel.

![Gestor de menú](docs/img/gestor-menu.jpg)

## Qué hace

- Mesas atendidas por los mozos desde el celular, con comandas que llegan a cocina.
- Pedidos de delivery y retiro tomados por teléfono desde caja.
- Caja con apertura y cierre, ventas del día y resumen por medio de pago.
- Reservas de mesa cargadas por el personal.
- Usuarios con roles (administración, caja, cocina, mozos) y varios puestos trabajando a la vez, sincronizados en tiempo real.
- Impresión de tickets y personalización del local (logo, fondo, nombre y apariencia).

## Cómo está hecho

- Backend: Java 21, Spring Boot, Spring Security y JPA.
- Base de datos: H2 en archivo, guardada en la compu del local.
- Tiempo real: WebSocket (STOMP) entre todos los puestos de la red local.
- Frontend: HTML, CSS y JavaScript.
- Tests de servicios con JUnit (pedidos, ventas, reservas, usuarios, promociones y cálculo de dinero).

> Los pedidos, el logo y las fotos de los platos de las capturas y de la demo son datos de ejemplo (fotos de [Unsplash](https://unsplash.com)).
