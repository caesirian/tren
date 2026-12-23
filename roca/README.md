# Tren Roca En Línea

Etapa actual: **fase 0 (sondeo)** de los ramales Ezeiza y Alejandro Korn. `index_prueba.html` es un prototipo de arribos, sin validar con datos reales.

Opcional: para correr el sondeo desde GitHub, copiar `roca-sonda.yml` en `.github/workflows/` (Actions → "Roca - sondeo" → Run workflow).

Requiere Node 21 o superior. Sin dependencias.

```bash
cd roca
node sonda.mjs             # dejar corriendo (Ctrl+C para cortar)
node sonda.mjs --informe   # ver cobertura de GPS, horarios y cancelaciones
```

Los datos quedan en `roca/datos/` y no se suben al repo.

## Para pasar a la fase 1
- Aparecen servicios de los dos ramales en las estaciones sondeadas.
- Una buena parte de los trenes en viaje trae GPS.
- Las cancelaciones y horas estimadas coinciden con lo que se ve en el andén.

Las listas de estaciones de `config.json` son preliminares: verificarlas contra la fuente.
