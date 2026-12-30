/*
 * CONFIGURACIÓN DEL SITIO · ARCHIPIÉLAGO VIVO
 * La clave anon de Supabase es pública (la protegen las políticas RLS).
 * Nunca pongas aquí la clave service_role.
 */
window.MAPA_CONFIG = {
  name: 'Archipiélago Vivo',
  tagline: 'Personas, colectivos y proyectos que cuidan, transforman y sostienen Canarias',
  siteUrl: 'https://archipielagovivo.org',
  // Mapa nuevo (enlace de «Ver tu ficha» al terminar la inscripción).
  // La dirección de los correos y las redes está en el panel → Ajustes.
  mapUrl: 'https://archipielagovivo.org/map/',
  // Páginas para compartir cada ficha, con su imagen (las genera scripts/fichas).
  shareUrl: 'https://archipielagovivo.org/ficha/',
  contactEmail: 'hola@archipielagovivo.org',
  privacyUrl: 'https://archipielagovivo.org/privacidad.html',
  privacyText: 'He leído [cómo cuidan mis datos].',
  formTypes: ['persona', 'entidad'],
  locale: 'es',
  // Los dos campos del lugar, en el formulario, Mi ficha y el panel.
  placeLabels: { area: 'Isla', locality: 'Municipio', wholeArea: 'Toda la isla' },

  supabaseUrl: 'https://bfgcnbqjlgwnepbtxpdk.supabase.co',
  supabaseAnonKey: 'sb_publishable_Iws1vCxP4I0qXSQhkMdElQ_wXD4DauW',
  imagesBucket: 'item-images',

  theme: {
    primary: '#0f5c6e',
    accent: '#f4a259',
    logo: 'https://archipielagovivo.org/logo.webp'
  },

  map: {
    center: [28.35, -15.9],
    zoom: 7,
    // Vista al abrir el mapa: todo el archipiélago, sin acercarse más de boundsZoom.
    bounds: [[27.6, -18.2], [29.45, -13.35]],
    boundsZoom: 8,
    // Cómo se suman las fichas según el zoom. Cada número es el zoom en que empieza
    // el paso; antes de `province`, un solo número con todas. Entre `item` y `all`,
    // los municipios donde no caben siguen sumados. En pantallas pequeñas, que abren
    // con menos zoom, las islas salen ya en la vista inicial. Sin `steps`, van sueltas.
    steps: { province: 5, island: 8, comarca: 9, municipality: 10, item: 11, all: 12 },
    maxZoom: 18,
    tiles: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; colaboradores de OpenStreetMap'
    },
    layers: [
      { slug: 'el-hierro', label: 'El Hierro', province: 'Santa Cruz de Tenerife' },
      { slug: 'la-gomera', label: 'La Gomera', province: 'Santa Cruz de Tenerife' },
      { slug: 'la-palma', label: 'La Palma', province: 'Santa Cruz de Tenerife' },
      { slug: 'tenerife', label: 'Tenerife', province: 'Santa Cruz de Tenerife' },
      { slug: 'gran-canaria', label: 'Gran Canaria', province: 'Las Palmas' },
      { slug: 'fuerteventura', label: 'Fuerteventura', province: 'Las Palmas' },
      { slug: 'lanzarote', label: 'Lanzarote', province: 'Las Palmas' },
      { slug: 'la-graciosa', label: 'La Graciosa', province: 'Las Palmas' },
      // `everywhere`: no es un sitio del mapa. Su círculo va en `at`; si no se ve, sale un botón fijo.
      { slug: 'canarias', label: 'Toda Canarias', everywhere: true, at: [29.05, -15.57] }
    ],
    // Filtros del mapa por campos de la ficha, además de «Qué» y «Dónde».
    filters: [
      { key: 'needs', label: 'Necesidades' },
      { key: 'offers', label: 'Ofrecimientos' },
      { key: 'tags', label: 'Etiquetas', closed: true }
    ],
    // Filtro por ámbito. Desde `nestedFrom`, al elegir uno salen también las fichas de
    // ámbitos más amplios; los menores muestran solo las suyas. Al elegir una isla en
    // «Dónde», las fichas de otros sitios con ámbito `covers` o mayor van en un listado aparte.
    scopes: {
      field: 'territory',
      label: 'Ámbito',
      nestedFrom: '4 - Isla',
      covers: '6 - Canarias',
      note: 'De isla en adelante salen también las de ámbito más amplio.',
      coversLabel: 'Ámbito Canarias o mayor',
      coversNote: 'Están en otro sitio, pero dicen tener un ámbito que incluye toda Canarias. Pregúntenles si llegan hasta aquí.'
    },
    // Zona que se dibuja al abrir una ficha, según su «Territorio».
    // radius: metros del círculo aproximado, si la ficha publica su punto exacto.
    // partial: la zona real es más pequeña, así que solo se traza el borde.
    zones: {
      url: 'municipios.geojson',
      attribution: 'Límites: <a href="https://opendata.sitcan.es/">Gobierno de Canarias</a> (simplificados) e ISTAC, <a href="https://creativecommons.org/licenses/by/3.0/es/">CC BY 3.0</a>',
      field: 'territory',
      levels: {
        '1 - Barrio': { level: 'municipality', partial: true, radius: 500 },
        '2 - Municipio': { level: 'municipality' },
        '3 - Comarca': { level: 'comarca' },
        '4 - Isla': { level: 'island' }
      },
      // Ámbitos más amplios: vista de la imagen para compartir (scripts/fichas).
      wide: {
        '5 - Varias islas': 'archipielago',
        '6 - Canarias': 'archipielago',
        '7 - Macaronesia': 'macaronesia',
        '8 - España': 'espana',
        '9 - Internacional': 'planeta'
      }
    }
  },

  // Blog: publicUrl es la página pública donde se lee (sirve para el
  // enlace «Ver en la web» del panel). Las imágenes van al bucket blog-images.
  blog: {
    title: 'Blog',
    publicUrl: 'https://archipielagovivo.org/blog.html',
    imagesBucket: 'blog-images'
  },

  // Agenda: la entidad elige qué es cada actividad (tipo) y de qué trata
  // (tema), y la agenda filtra por tipo.
  // Está en el menú, el pie y la portada desde que haya una publicada,
  // futura o pasada
  // (scripts/sitio/agenda.mjs y sitio/menu.js).
  agenda: {
    publicUrl: 'https://archipielagovivo.org/agenda.html',
    timeZone: 'Atlantic/Canary',
    topics: ['Arte y cultura', 'Música y escena', 'Cine y audiovisual', 'Medioambiente', 'Defensa del territorio',
      'Huerta y alimentación', 'Vecindad y participación', 'Comunidad y redes',
      'Infancia y familias', 'Salud y cuidados', 'Deporte', 'Comunicación y tecnología', 'Otros'],
    kinds: ['Taller o curso', 'Charla o encuentro', 'Espectáculo o concierto', 'Exposición', 'Mercado o feria',
      'Ruta o salida', 'Manifestación o concentración', 'Voluntariado o trabajo colectivo', 'Convocatoria', 'Lanzamiento o presentación', 'Herramienta o recurso', 'Otro'],
    // La banda que cruza el cartel. Las letras van en blanco: el color, oscuro.
    bands: { cancelled: { text: 'CANCELADO', color: '#d3120f' }, postponed: { text: 'APLAZADO', color: '#b85300' } }
  },

  // Redes con publicación automática (por API): el formulario las pide primero.
  autoMentionNetworks: ['bsky', 'mastodon', 'pixelfed', 'telegram'],

  pendingLabel: 'Pendiente de verificación',
  // Fichas de oficio: las puso el equipo sin que la entidad se inscribiera.
  teamLabel: 'Añadida de oficio',

  // Si la ficha trae videopresentación, el permiso de publicación lo dice.
  consentsWithVideo: {
    publication: 'Pueden publicar en el mapa los datos que he marcado como públicos y mi videopresentación en Archipiélago Vivo TV, y escribirme si tienen dudas sobre mi ficha.'
  },

  // Al inscribirse, novedades y Telegram son una pregunta de sí o no que
  // hay que contestar (sin respuesta puesta). En «Mi ficha», interruptores.
  communityIntro: 'Queremos crear comunidad, no solo un mapa.',
  consentQuestions: {
    newsletter: '¿Te apuntas a recibir las novedades por correo cada dos semanas?',
    telegram: '¿Te unes a la comunidad de Telegram de Archipiélago Vivo?'
  },
  consentHelp: {
    telegram: 'Es la forma más sencilla de conocer a quienes se van sumando y estar al día.'
  },

  // Textos de los permisos del formulario (en «ustedes», como en Canarias).
  consents: {
    publication: 'Pueden publicar en el mapa los datos que he marcado como públicos y escribirme si tienen dudas sobre mi ficha.',
    telegram: 'Quiero entrar en la comunidad de Telegram de Archipiélago Vivo.',
    newsletter: 'Quiero recibir las novedades por correo cada dos semanas.',
    youtube: 'Pueden subir una copia de mi videopresentación a su canal de YouTube.'
  }
};
