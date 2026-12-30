# Archipiélago Vivo

Código de [archipielagovivo.org](https://archipielagovivo.org/), el mapa vivo de las personas, colectivos y proyectos que cuidan, transforman y sostienen Canarias.

Aquí están la web, el mapa, la inscripción, la agenda, el blog, el panel del equipo y la base de datos.

> Este repositorio es público. Contiene el sistema, **no los datos privados** de las personas y entidades inscritas.

## Qué hay en la web

| Página | Para qué sirve | Código |
|---|---|---|
| [Portada](https://archipielagovivo.org/) y textos legales | Presentar el proyecto | `web/` |
| [Mapa](https://archipielagovivo.org/map/) | Encontrar fichas por lugar, tipo, necesidades, ofrecimientos y etiquetas | `map/` |
| [Inscripción](https://archipielagovivo.org/inscripcion/) | Darse de alta como persona o entidad | `inscripcion/` |
| [Mi ficha](https://archipielagovivo.org/mi-ficha/) | Cambiar la ficha propia y publicar actividades | `mi-ficha/` |
| [Agenda](https://archipielagovivo.org/agenda.html) | Ver las actividades en lista o calendario | `web/agenda.html`, `agenda/` |
| [Blog](https://archipielagovivo.org/blog.html) | Leer las entradas que escribe el equipo | `web/blog.html`, `blog/` |
| [Boletín y comunidad](https://archipielagovivo.org/boletin/) | Suscribirse sin tener ficha | `boletin/` |
| [Panel](https://archipielagovivo.org/admin/) | Verificar, editar y difundir. Solo para el equipo | `admin/` |

## Cómo funciona

Las páginas son HTML, CSS y JavaScript sin compilar, publicadas en GitHub Pages. Los datos están en [Supabase](https://supabase.com): base de datos, acceso por correo, imágenes y funciones.

```text
 Inscripción · Mi ficha · Panel
              │
              ▼
 Supabase: base de datos, imágenes y funciones
              │
              ├─► Mapa, agenda y blog, que leen lo público en el momento
              ├─► Una página con imagen para compartir cada ficha verificada
              ├─► Bienvenidas en redes y Telegram, y borrador del boletín
              └─► Vídeos de presentación para la TV
```

El recorrido de una ficha:

1. Alguien rellena la inscripción. La ficha sale en el mapa al momento, con la marca de *pendiente de verificación*, y el equipo recibe un aviso por correo.
2. El equipo la revisa en el panel y la verifica. La marca desaparece y queda preparada su bienvenida en redes, que se publica cuando el equipo la aprueba.
3. Su responsable puede cambiarla desde Mi ficha. Si ya estaba verificada, el equipo revisa los cambios antes de publicarlos. Borrar un dato o hacerlo privado se aplica al momento.

El equipo también puede añadir entidades que no se han inscrito. Son las *fichas de oficio*: la entidad puede hacerse cargo de la suya o pedir que se quite.

## Carpetas

| Carpeta | Contenido |
|---|---|
| `web/` | Portada, agenda, blog, textos legales, estilos y medición. Va en la raíz del sitio |
| `sitio/` | Cabecera, menú, pie y colores comunes. Se cambian solo aquí |
| `map/` | Mapa con Leaflet, ficha lateral, filtros y límites de municipios, comarcas e islas |
| `inscripcion/`, `mi-ficha/`, `boletin/`, `admin/` | Las páginas de la tabla anterior |
| `agenda/`, `blog/` | Código que comparten la agenda y el blog con Mi ficha y el panel |
| `mantenimiento/` | Página que abre el correo de aviso cuando hay que renovar una clave |
| `config/site.js` | Configuración pública: dirección de Supabase, islas, filtros, colores y textos |
| `supabase/` | Migraciones, datos iniciales (`seed/`) y funciones (`functions/`) |
| `scripts/` | Montaje de la web, páginas para compartir, límites municipales, importación y exportación |
| `docs/` | Documentación técnica |
| `apps-script/` | Código de la hoja de Google anterior. Ver [Sistema anterior](#sistema-anterior) |

## Hacer un cambio

1. Crear una rama y abrir un *pull request* hacia `main`.
2. Al fusionarlo, la web se publica sola en unos minutos. Si cambia algo en `supabase/`, también se despliega la base de datos.

Para publicar sin esperar: **Actions → Publicar la web → Run workflow**.

Los textos de las fichas, las entradas del blog, las actividades, los tipos de ficha y los ajustes de difusión no están en el código: se cambian en el panel.

### Ver la web en el ordenador

Hacen falta Node 22 y Python 3. Desde la raíz del repositorio:

```sh
rm -rf /tmp/web && cp -r . /tmp/web && cp -a /tmp/web/web/. /tmp/web/
node scripts/sitio/montar.mjs /tmp/web --agenda si
python3 -m http.server 8000 --directory /tmp/web
```

La web queda en `http://localhost:8000/`. **Se conecta a la base de datos real**: una inscripción de prueba sale en el mapa público.

### Pruebas

```sh
npm ci --prefix scripts/fichas
npm ci --prefix scripts/municipios
node --test admin/*.test.mjs agenda/*.test.mjs scripts/*/*.test.mjs supabase/functions/*/*.test.mjs
```

### Migraciones de la base de datos

Cada cambio es un archivo nuevo en `supabase/migrations/`; los ya desplegados no se modifican. El número del nombre tiene que ser mayor que el último de `main` y no repetirse en otro *pull request* abierto. Si se repite, el despliegue falla.

## Tareas automáticas

Están en `.github/workflows/`.

| Tarea | Cuándo | Qué hace |
|---|---|---|
| Publicar la web | Al cambiar `main`, por horario y tras cada difusión | Monta las páginas, genera las de compartir y publica |
| Desplegar Supabase | Al cambiar `supabase/` en `main` | Aplica migraciones, guarda secretos y despliega funciones |
| Difusión de fichas verificadas | Cada 15 minutos | Publica las bienvenidas aprobadas y, cada dos semanas, deja el borrador del boletín en Brevo |
| Mantenimiento | Cada día | Avisa por correo de las claves por renovar |
| Supabase keepalive | Lunes y jueves | Evita que el proyecto gratuito de Supabase se pause |
| Comprobar migraciones | En cada *pull request* con migraciones | Avisa si hay números repetidos |

GitHub se salta a veces las tareas con horario. Por eso la base de datos lanza además, cada 5 minutos, las bienvenidas y los avisos de la agenda en Telegram.

El boletín nunca se envía solo: alguien del equipo lo revisa y lo envía desde Brevo.

## Datos y privacidad

- Las páginas públicas leen vistas, como `public_items`, que dejan fuera lo privado, lo oculto y lo rechazado. Las reglas de acceso (RLS) están en las migraciones.
- La clave de `config/site.js` es pública. La `service_role`, la contraseña de la base de datos y las claves de Brevo, redes y Telegram van en los secretos de GitHub, nunca en el código.
- No se suben al repositorio hojas exportadas, listas de correos ni otros datos personales. Lo que se sube queda en el historial aunque después se borre.

## Otros repositorios

| Repositorio | Qué hace hoy |
|---|---|
| [`tv`](https://github.com/ArchipielagoVivo/tv) | [Archipiélago Vivo TV](https://tv.archipielagovivo.org/) |
| [`data`](https://github.com/ArchipielagoVivo/data) | Prepara cada hora la programación de la TV. Sus archivos `map/` son del mapa anterior |
| [`img`](https://github.com/ArchipielagoVivo/img) | Imágenes de las fichas que vienen de la hoja de Google. Las nuevas se guardan en Supabase |
| [`inscripcion`](https://github.com/ArchipielagoVivo/inscripcion) | Lleva los enlaces y códigos QR antiguos a la inscripción actual |
| [`www`](https://github.com/ArchipielagoVivo/www) | Copia de la web anterior y servidor de la medición de visitas |

## Sistema anterior

Las fichas estaban en una hoja de Google con Apps Script y el mapa, en uMap. Las fichas y el mapa ya no dependen de ellos.

**La TV sí**: sus canales, programas y catálogo siguen en la hoja y llegan por Apps Script. No hay que apagarlos mientras sea así. El código de `apps-script/src/` se copia a mano en el editor de Google y puede no coincidir con el que está en uso.

## Documentación

- [Guía de funcionamiento](docs/guia-de-funcionamiento.md): cómo se usa la web, para entidades, personas y equipo.
- [Puesta en marcha](docs/puesta-en-marcha.md): Supabase, secretos, despliegue, dominio y acceso al panel.
- [Inscripción y verificación](docs/inscripcion-y-verificacion.md): formulario, avisos, moderación, agenda, fichas de oficio, difusión y boletín.
- [Compartir una ficha](docs/compartir-fichas.md): páginas e imágenes para redes.
- [Blog](docs/blog.md).
- [Renovar la clave de Pixelfed](docs/renovar-pixelfed.md).

## Contacto

[hola@archipielagovivo.org](mailto:hola@archipielagovivo.org)
