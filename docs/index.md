---
layout: home
title: omniwebhook
hero:
  name: omniwebhook
  text: Webhooks firmados, iguales en cualquier stack
  tagline: Verificar la firma, procesar cada evento una sola vez y emitir con Standard Webhooks. El mismo comportamiento en TypeScript y en Python.
  actions:
    - theme: brand
      text: Primeros pasos
      link: /primeros-pasos
    - theme: alt
      text: Recibir webhooks
      link: /recibir
    - theme: alt
      text: Emitir webhooks
      link: /emitir
    - theme: alt
      text: Especificación
      link: /especificacion
features:
  - title: Las mismas reglas para recibir
    details: Verificar la firma, rechazar lo viejo, rechazar lo ambiguo y procesar cada evento una sola vez, con un resultado tipado en vez de excepciones.
  - title: Un formato abierto para emitir
    details: Lo que sale se firma con Standard Webhooks, con reintentos definidos como datos y una política que impide entregar a direcciones internas.
  - title: Cualquier proveedor, base o cliente HTTP
    details: El núcleo no los conoce. Son puertos, y cada uno se resuelve con un adaptador.
  - title: El mismo comportamiento en cada lenguaje
    details: Una especificación y vectores de conformidad compartidos. Los dos paquetes corren los mismos casos y una prueba los compara pedido por pedido.
---

## Instalación

```bash
npm install omniwebhook                   # TypeScript
npm install standardwebhooks              # sólo para omniwebhook/standard

pip install omniwebhook                   # Python
pip install "omniwebhook[standard]"       # con la librería de referencia de Standard Webhooks
```

Los dos paquetes están publicados y cubren la especificación completa, pero antes de la 1.0 la API
puede cambiar entre versiones menores. La página de [compatibilidad](compatibilidad.md) dice qué
se puede dar por estable.

## Por dónde seguir

| | |
|---|---|
| [Primeros pasos](primeros-pasos.md) | De la instalación al primer webhook recibido y al primero emitido |
| [Guía para recibir](recibir.md) | Esquemas, almacenes, claves de evento y respuestas |
| [Guía para emitir](emitir.md) | Firma, política de URLs, reintentos, bandeja de salida y salud de destinos |
| [Telemetría](telemetria.md) | Métricas y trazas con OpenTelemetry |
| [Ejemplos](../examples/README.md) | Receptores mínimos y una bandeja de salida, probados en la integración continua |
| [Especificación](../spec/SPEC.md) | El comportamiento que comparten todos los paquetes |
| [Diagnóstico](diagnostico.md) | Qué mirar cuando un webhook no se procesa o no llega |
| [Glosario](glosario.md) | Los términos de esta documentación y cómo se llaman en el código |
| [Decisiones de arquitectura](adr/README.md) | Por qué está hecho así |
