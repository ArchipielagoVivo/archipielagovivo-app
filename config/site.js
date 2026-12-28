/*
 * CONFIGURACIÓN DEL SITIO · ARCHIPIÉLAGO VIVO
 * La clave anon de Supabase es pública (la protegen las políticas RLS).
 * Nunca pongas aquí la clave service_role.
 */
window.MAPA_CONFIG = {
  name: 'Archipiélago Vivo',
  tagline: 'Personas, colectivos y proyectos que cuidan, transforman y sostienen Canarias',
  siteUrl: 'https://archipielagovivo.org',
  contactEmail: '',
  privacyUrl: 'https://archipielagovivo.org/privacidad.html',
  formTypes: ['persona', 'entidad'],
  locale: 'es',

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
    maxZoom: 18,
    tiles: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      attribution: '&copy; colaboradores de OpenStreetMap'
    },
    layers: [
      { slug: 'el-hierro', label: 'El Hierro' },
      { slug: 'la-gomera', label: 'La Gomera' },
      { slug: 'la-palma', label: 'La Palma' },
      { slug: 'tenerife', label: 'Tenerife' },
      { slug: 'gran-canaria', label: 'Gran Canaria' },
      { slug: 'fuerteventura', label: 'Fuerteventura' },
      { slug: 'lanzarote', label: 'Lanzarote' },
      { slug: 'la-graciosa', label: 'La Graciosa' },
      { slug: 'canarias', label: 'Toda Canarias' }
    ],
    spreadMeters: { locality: 350, area: 3000, region: 15000 }
  },

  // Blog: publicUrl es la página pública donde se lee (sirve para el
  // enlace «Ver en la web» del panel). Las imágenes van al bucket blog-images.
  blog: {
    title: 'Blog',
    publicUrl: 'https://archipielagovivo.org/blog.html',
    imagesBucket: 'blog-images'
  },

  // Redes con publicación automática (por API): el formulario las pide primero.
  autoMentionNetworks: ['bsky', 'mastodon', 'pixelfed', 'telegram'],

  pendingLabel: 'Pendiente de verificación',

  consents: {
    publication: '¿Autorizas la publicación de la información proporcionada en el mapa? Autorizas a Archipiélago Vivo a publicar en el mapa los datos destinados a ser públicos, respetando los campos que hayas indicado como privados.',
    contact: '¿Podemos contactar contigo sobre tu registro?',
    whatsapp: '¿Quieres formar parte de la comunidad de Archipiélago Vivo en WhatsApp?',
    newsletter: '¿Quieres recibir el correo de Archipiélago Vivo cada dos semanas?',
    youtube: 'Si el vídeo no está alojado en YouTube, ¿nos autorizas a subir una copia al canal de Archipiélago Vivo?'
  }
};
