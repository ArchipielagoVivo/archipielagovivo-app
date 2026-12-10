/*
 * CONFIGURACIÓN DE INSTANCIA · PLANTILLA
 * Copia este archivo como config/instance.js y rellénalo.
 * Es lo ÚNICO que hay que tocar para que el mapa, el panel y el
 * formulario hablen de tu proyecto y de tu territorio.
 *
 * La clave anon de Supabase es pública por diseño (la protegen las
 * políticas RLS). NUNCA pongas aquí la service_role.
 */
window.MAPA_CONFIG = {
  name: 'Mi Mapa Vivo',
  tagline: 'Personas y colectivos que cuidan el territorio',
  siteUrl: 'https://example.org',
  contactEmail: 'hola@example.org',
  privacyUrl: '',
  formTypes: ['persona', 'entidad'],
  locale: 'es',

  supabaseUrl: 'https://TU-PROYECTO.supabase.co',
  supabaseAnonKey: 'TU-CLAVE-ANON',
  imagesBucket: 'entity-images',

  theme: {
    primary: '#1f6f5c',
    accent: '#f2a541',
    logo: '../config/logo.svg'
  },

  map: {
    center: [40.4168, -3.7038],
    zoom: 6,
    maxZoom: 18,
    tiles: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; colaboradores de OpenStreetMap'
    },
    // slug = valor de locations.layer · label = nombre en la leyenda
    layers: [
      { slug: 'general', label: 'Todo el territorio' },
      { slug: 'norte', label: 'Zona Norte' }
    ],
    // Dispersión visual de puntos que comparten ubicación (metros)
    spreadMeters: { locality: 350, area: 3000, region: 15000 }
  },

  // Texto que acompaña al icono de "pendiente de verificar"
  // Blog: publicUrl es la página pública donde se lee (sirve para el
  // enlace «Ver en la web» del panel). Las imágenes van al bucket blog-images.
  blog: {
    title: 'Blog',
    publicUrl: 'https://example.org/blog/',
    imagesBucket: 'blog-images'
  },

  pendingLabel: 'Pendiente de verificación',

  // Textos legales de consentimiento que muestra el formulario
  consents: {
    publication: '¿Autorizas la publicación en el mapa de los datos que no hayas marcado como privados?',
    contact: '¿Podemos contactar contigo sobre tu registro?',
    newsletter: '¿Quieres recibir novedades por correo?'
  }
};
