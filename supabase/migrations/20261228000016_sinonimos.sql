-- ARCHIPIÉLAGO VIVO · Buscador por sinónimos y etiquetas en el formulario.
--
-- synonyms (en los campos con lista): { "Nuestra opción": ["sinónimo", …] }.
-- Solo ayudan a buscar; lo que se guarda en la ficha es nuestra opción.
-- El equipo los cambia en el panel → Tipos. No pisa los que ya hubiera.
--
-- type "tags" (Etiquetas): texto separado por comas, como hasta ahora; el
-- formulario lo muestra como etiquetas y sugiere las que ya usan otras fichas.

update public.item_types t
set fields = (
  select jsonb_agg(
           case
             when s.words is not null and f ->> 'type' = 'multiselect' and not (f ? 'synonyms')
               then f || jsonb_build_object('synonyms', s.words)
             when f ->> 'key' = 'tags' and f ->> 'type' = 'text'
               then jsonb_build_object('help', 'Palabras sueltas que ayudan a encontrar la ficha. Si ya existe una parecida, elígela para que salgan juntas.') || f || '{"type": "tags"}'::jsonb
             else f
           end
           order by e.ord)
  from jsonb_array_elements(t.fields) with ordinality as e(f, ord)
  left join (values
    ('category', '{
      "Agricultura": ["campo", "huerta", "huerto", "cultivo", "finca", "agroecología", "agricultura ecológica", "permacultura", "ganadería", "viña", "semillas", "medianías", "soberanía alimentaria"],
      "Arquitectura": ["edificios", "construcción", "bioconstrucción", "obra", "casas", "rehabilitación"],
      "Arte": ["pintura", "escultura", "ilustración", "dibujo", "artes plásticas", "artes visuales", "artista", "grafiti", "mural", "performance", "galería"],
      "Artesanía": ["oficios", "alfarería", "cerámica", "cestería", "tejidos", "telar", "calado", "bordado", "madera", "cuero", "hecho a mano"],
      "Audiovisual": ["cine", "vídeo", "documental", "fotografía", "película", "cortometraje", "televisión", "animación", "rodaje"],
      "Biodiversidad": ["flora", "fauna", "plantas", "animales", "aves", "especies", "botánica", "insectos", "abejas", "endemismos"],
      "Ciencia": ["investigación", "astronomía", "física", "biología", "geología", "laboratorio", "ciencia ciudadana", "divulgación científica"],
      "Comunicación": ["prensa", "periodismo", "radio", "podcast", "medios", "noticias", "redes sociales", "revista", "marketing"],
      "Cultura": ["teatro", "danza", "baile", "circo", "folclore", "escena", "artes escénicas", "festival", "espectáculo", "fiestas"],
      "Defensa del territorio": ["activismo", "ecologismo", "territorio", "lucha", "plataforma", "movimiento social", "moratoria", "macroproyectos", "colonialismo", "Canarias tiene un límite"],
      "Deporte": ["actividad física", "fútbol", "surf", "senderismo", "ciclismo", "bicicleta", "escalada", "lucha canaria", "yoga", "natación", "juegos tradicionales"],
      "Derechos sociales": ["igualdad", "feminismo", "mujeres", "LGTBIQ+", "migración", "antirracismo", "inclusión", "discapacidad", "diversidad", "pobreza", "justicia social", "derechos humanos", "salud", "cuidados", "solidaridad", "trabajo"],
      "Diseño": ["diseño gráfico", "moda", "interiorismo", "producto", "maquetación", "tipografía", "marca"],
      "Educación": ["escuela", "colegio", "instituto", "universidad", "formación", "enseñanza", "pedagogía", "crianza", "clases", "docencia", "aprendizaje"],
      "Gastronomía": ["cocina", "comida", "alimentación", "restaurante", "vino", "queso", "gofio", "mojo", "café", "recetas", "producto local"],
      "Historia": ["pasado", "arqueología", "guanches", "población indígena", "archivo", "historiografía"],
      "Innovación": ["emprendimiento", "startup", "nuevas ideas", "I+D", "innovación social", "laboratorio ciudadano"],
      "Literatura": ["libros", "lectura", "poesía", "escritura", "cuentos", "novela", "editorial", "librería", "club de lectura", "narración oral"],
      "Mar": ["océano", "costa", "playa", "pesca", "marino", "buceo", "navegación", "cetáceos", "litoral", "submarinismo"],
      "Medioambiente": ["ecología", "ecológico", "naturaleza", "medio ambiente", "ambiental", "cambio climático", "reforestación", "bosque", "monte", "limpieza", "contaminación", "conservación"],
      "Memoria": ["memoria histórica", "memoria oral", "testimonios", "recuerdos", "mayores", "tradición oral", "represión franquista"],
      "Música": ["conciertos", "canto", "banda", "coro", "timple", "folclore", "DJ", "instrumentos", "canción"],
      "Paisaje": ["territorio", "jardinería", "jardines", "senderos", "miradores", "geografía", "bancales"],
      "Participación ciudadana": ["vecinos", "vecindario", "asamblea", "asociacionismo", "política", "democracia", "comunidad", "barrio", "ciudadanía", "voluntariado"],
      "Patrimonio": ["tradiciones", "folclore", "monumentos", "etnografía", "bienes culturales", "arqueología", "costumbres", "silbo gomero"],
      "Sostenibilidad": ["reciclaje", "residuos", "economía circular", "energía renovable", "energía solar", "agua", "consumo responsable", "decrecimiento", "movilidad sostenible", "segunda mano", "transición ecológica"],
      "Tecnología": ["informática", "software libre", "programación", "internet", "web", "digital", "robótica", "datos", "inteligencia artificial", "código abierto"],
      "Turismo responsable": ["viajes", "ecoturismo", "turismo rural", "turismo sostenible", "alojamiento", "rutas guiadas", "visitas"],
      "Urbanismo": ["ciudad", "planificación", "espacio público", "calles", "barrio", "movilidad", "ordenación del territorio"],
      "Vivienda": ["alquiler", "casa", "hogar", "desahucios", "sindicato de inquilinas", "cohousing", "vivienda cooperativa", "okupación", "vacacional"]
    }'::jsonb),
    ('activity', '{
      "Acompañamiento": ["apoyo", "escucha", "orientación", "ayuda", "terapia", "mediación", "asesoría"],
      "Activismo": ["reivindicación", "protesta", "lucha", "movilización", "campañas", "defensa", "manifestación"],
      "Agricultura": ["cultivo", "huerta", "huerto", "siembra", "cosecha", "campo", "agroecología", "permacultura"],
      "Artesanía": ["oficios", "cerámica", "alfarería", "cestería", "costura", "telar", "carpintería", "hecho a mano"],
      "Comercialización": ["venta", "tienda", "mercado", "mercadillo", "distribución", "comercio", "grupo de consumo"],
      "Comunicación": ["prensa", "radio", "podcast", "redes sociales", "periodismo", "difusión", "noticias"],
      "Conservación": ["protección", "cuidado de la naturaleza", "reforestación", "limpieza", "preservación", "custodia del territorio"],
      "Creación artística": ["arte", "pintura", "música", "teatro", "danza", "escultura", "ilustración", "cine", "escritura", "fotografía"],
      "Cuidados": ["salud", "bienestar", "atención", "dependencia", "crianza", "terapias", "cuidar"],
      "Diseño": ["diseño gráfico", "diseño web", "maquetación", "moda", "cartelería", "ilustración"],
      "Divulgación": ["charlas", "conferencias", "difusión", "sensibilización", "concienciación", "jornadas"],
      "Documentación": ["archivo", "registro", "catalogación", "inventario", "digitalización", "fotografía", "entrevistas"],
      "Edición": ["editorial", "libros", "maquetación", "fanzines", "corrección de textos", "montaje de vídeo"],
      "Educación": ["enseñanza", "escuela", "clases", "educación ambiental", "pedagogía", "ocio educativo", "campamentos"],
      "Exposición": ["muestra", "galería", "exhibición", "museo", "instalación artística"],
      "Formación": ["cursos", "talleres", "capacitación", "clases", "aprendizaje", "seminarios"],
      "Ganadería": ["cabras", "ovejas", "animales", "pastoreo", "quesería", "queso", "granja", "apicultura"],
      "Gestión comunitaria": ["autogestión", "asamblea", "cooperativa", "centro social", "huerto comunitario", "apoyo mutuo", "vecinos"],
      "Innovación": ["emprendimiento", "tecnología", "prototipos", "I+D", "nuevas ideas"],
      "Investigación": ["estudios", "ciencia", "análisis", "tesis", "trabajo de campo", "informes"],
      "Organización de eventos": ["festivales", "fiestas", "ferias", "encuentros", "jornadas", "conciertos", "congresos"],
      "Pesca": ["mar", "marisqueo", "pescado", "cofradía", "barco", "pesca artesanal"],
      "Producción": ["fabricación", "elaboración", "producción audiovisual", "productora", "obrador", "transformación"],
      "Programación cultural": ["agenda", "conciertos", "teatro", "cine", "ciclos", "actividades culturales", "espectáculos"],
      "Publicación": ["revista", "libros", "fanzine", "blog", "boletín", "artículos"],
      "Residencias": ["residencias artísticas", "estancias", "alojamiento de artistas", "acogida"],
      "Restauración": ["rehabilitación", "recuperación", "reparación", "restaurar patrimonio", "arreglos", "reforma"],
      "Servicios": ["asesoría", "consultoría", "profesional", "atención al público", "gestoría", "alquiler"],
      "Voluntariado": ["ayuda", "colaboración", "solidaridad", "acción social", "voluntarios"]
    }'::jsonb),
    ('audience', '{
      "Administraciones públicas": ["ayuntamiento", "cabildo", "gobierno", "instituciones", "municipio", "sector público"],
      "Artistas": ["creadores", "músicos", "pintores", "artesanos", "actores", "bailarines", "escritores", "cineastas"],
      "Colectivos vecinales": ["vecinos", "vecindario", "barrio", "asociación de vecinos", "comunidad", "AAVV"],
      "Comunidad educativa": ["colegios", "escuelas", "institutos", "profesorado", "alumnado", "estudiantes", "universidad", "docentes", "AMPA"],
      "Empresas": ["negocios", "comercios", "pymes", "autónomos", "emprendedores", "cooperativas"],
      "Familias": ["madres", "padres", "hogares", "crianza", "abuelos"],
      "Infancia": ["niños", "niñas", "menores", "bebés", "peques", "chiquillos", "chiquillaje"],
      "Investigadores": ["científicos", "académicos", "universidad", "doctorandos", "investigadoras"],
      "Juventud": ["jóvenes", "adolescentes", "estudiantes", "chicos"],
      "Personas adultas": ["adultos", "adultas", "mayores de edad"],
      "Personas mayores": ["tercera edad", "ancianos", "abuelos", "jubilados", "pensionistas", "gente mayor", "mayores de 65"],
      "Profesionales": ["trabajadores", "técnicos", "especialistas", "sector", "autónomos"],
      "Público general": ["todo el mundo", "cualquiera", "todos los públicos", "todas las edades", "toda la gente", "ciudadanía", "población"],
      "Turistas": ["visitantes", "viajeros", "extranjeros", "turismo", "guiris"]
    }'::jsonb),
    ('needs', '{
      "Asesoramiento técnico": ["asesoría", "consultoría", "legal", "abogacía", "contabilidad", "gestoría", "trámites", "papeleo", "ayuda experta"],
      "Colaboración artística": ["artistas", "ilustración", "música", "pintura", "creadores", "mural"],
      "Colaboración técnica": ["técnicos", "ingeniería", "sonido", "iluminación", "montaje", "informática"],
      "Desarrollo web": ["página web", "programación", "informática", "tienda online", "app", "sitio web"],
      "Difusión": ["publicidad", "redes sociales", "comunicación", "prensa", "promoción", "visibilidad", "dar a conocer"],
      "Diseño gráfico": ["logo", "cartel", "imagen", "ilustración", "maquetación", "folleto"],
      "Documentación": ["archivo", "información", "bibliografía", "fotos antiguas", "datos"],
      "Donaciones": ["dinero", "aportaciones", "ayuda económica", "micromecenazgo", "crowdfunding", "donativos"],
      "Espacios": ["local", "sala", "terreno", "sede", "almacén", "lugar", "oficina", "finca"],
      "Financiación": ["dinero", "subvenciones", "ayudas", "fondos", "préstamo", "inversión", "crowdfunding", "becas"],
      "Fotografía": ["fotos", "fotógrafo", "imágenes", "cámara", "reportaje"],
      "Investigación": ["estudios", "análisis", "datos", "científicos", "universidad"],
      "Materiales": ["herramientas", "equipos", "mobiliario", "maquinaria", "suministros", "ordenadores", "libros", "semillas"],
      "Mentoría": ["orientación", "guía", "acompañamiento", "consejo", "aprender", "tutoría"],
      "Participación": ["gente", "público", "personas", "asistentes", "vecinos", "implicación"],
      "Patrocinios": ["sponsor", "mecenazgo", "empresas", "dinero", "patrocinador"],
      "Socios": ["socias", "miembros", "alianzas", "compañeros", "afiliados", "equipo"],
      "Traducción": ["idiomas", "inglés", "alemán", "intérprete", "lengua de signos", "subtítulos"],
      "Vídeo": ["audiovisual", "grabación", "edición", "montaje", "cámara", "rodaje"],
      "Voluntariado": ["voluntarios", "manos", "ayuda", "colaboradores", "personas"]
    }'::jsonb),
    ('offers', '{
      "Archivo": ["documentos", "fotos antiguas", "fondo documental", "hemeroteca", "biblioteca"],
      "Asesoramiento": ["asesoría", "consejo", "orientación", "ayuda", "acompañamiento", "mentoría"],
      "Charlas": ["conferencias", "ponencias", "coloquios", "presentaciones", "debates"],
      "Conciertos": ["música", "actuaciones", "directos", "recitales", "banda"],
      "Consultoría": ["asesoría", "servicios profesionales", "estudios", "informes", "proyectos"],
      "Espacios": ["local", "sala", "terreno", "sede", "lugar", "coworking", "escenario", "finca", "almacén"],
      "Exposiciones": ["muestras", "arte", "galería", "exhibición"],
      "Formación": ["cursos", "clases", "enseñanza", "capacitación", "aprendizaje"],
      "Intercambio de semillas": ["banco de semillas", "semillero", "plantas", "esquejes", "trueque", "huerto"],
      "Investigación": ["estudios", "ciencia", "análisis", "informes", "datos"],
      "Material documental": ["documentación", "fotos", "vídeos", "grabaciones", "mapas", "información"],
      "Publicaciones": ["libros", "revistas", "artículos", "fanzines", "boletín"],
      "Recursos educativos": ["material didáctico", "guías", "fichas", "unidades didácticas", "juegos", "escuela"],
      "Red de contactos": ["contactos", "networking", "alianzas", "colaboraciones", "comunidad"],
      "Residencias": ["residencias artísticas", "estancias", "alojamiento", "acogida"],
      "Talleres": ["cursos", "clases", "actividades prácticas", "manualidades", "formación"],
      "Visitas": ["visitas guiadas", "rutas", "excursiones", "recorridos", "puertas abiertas"],
      "Voluntariado": ["voluntarios", "ayuda", "manos", "tiempo", "colaboración"]
    }'::jsonb)
  ) as s(key, words) on s.key = f ->> 'key'
)
where t.slug in ('entidad', 'persona')
  and jsonb_array_length(t.fields) > 0;
