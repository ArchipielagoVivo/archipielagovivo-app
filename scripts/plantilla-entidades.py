#!/usr/bin/env python3
"""Genera admin/plantilla-entidades.xlsx, el Excel para añadir fichas de oficio.

    pip install openpyxl && python3 scripts/plantilla-entidades.py

Lo lee admin/team-map.js, que reconoce las columnas por su título. Las opciones
salen de supabase/seed/types.sql; si el equipo las cambia en el panel → Tipos,
hay que pasarlas aquí y volver a generarlo (el panel avisa de las que no conoce).
Los municipios llevan el mismo nombre que en la tabla `locations`.
"""
import json
import re
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation
from openpyxl.worksheet.properties import PageSetupProperties

ROOT = Path(__file__).resolve().parent.parent
LAST_ROW = 501  # 500 entidades, el tope de import_team_items

MUNICIPIOS = {
    'El Hierro': 'El Pinar de El Hierro|Frontera|Valverde',
    'Fuerteventura': 'Antigua|Betancuria|La Oliva|Pájara|Puerto del Rosario|Tuineje',
    'Gran Canaria': 'Agaete|Agüimes|Artenara|Arucas|Firgas|Gáldar|Ingenio|La Aldea de San Nicolás|Las Palmas de Gran Canaria|'
                    'Mogán|Moya|San Bartolomé de Tirajana|Santa Brígida|Santa Lucía de Tirajana|Santa María de Guía de Gran Canaria|'
                    'Tejeda|Telde|Teror|Valleseco|Valsequillo de Gran Canaria|Vega de San Mateo',
    'La Gomera': 'Agulo|Alajeró|Hermigua|San Sebastián de la Gomera|Valle Gran Rey|Vallehermoso',
    'La Graciosa': '',
    'La Palma': 'Barlovento|Breña Alta|Breña Baja|El Paso|Fuencaliente de la Palma|Garafía|Los Llanos de Aridane|Puntagorda|'
                'Puntallana|San Andrés y Sauces|Santa Cruz de la Palma|Tazacorte|Tijarafe|Villa de Mazo',
    'Lanzarote': 'Arrecife|Haría|San Bartolomé|Teguise|Tías|Tinajo|Yaiza',
    'Tenerife': 'Adeje|Arafo|Arico|Arona|Buenavista del Norte|Candelaria|El Rosario|El Sauzal|El Tanque|Fasnia|Garachico|'
                'Granadilla de Abona|Guía de Isora|Güímar|Icod de los Vinos|La Guancha|La Matanza de Acentejo|La Orotava|'
                'La Victoria de Acentejo|Los Realejos|Los Silos|Puerto de la Cruz|San Cristóbal de La Laguna|San Juan de la Rambla|'
                'San Miguel de Abona|Santa Cruz de Tenerife|Santa Úrsula|Santiago del Teide|Tacoronte|Tegueste|Vilaflor de Chasna',
    'Canarias': '',  # para las que trabajan en todo el archipiélago
}


def options(field):
    sql = (ROOT / 'supabase/seed/types.sql').read_text(encoding='utf-8')
    found = re.search(r'"key": "%s".*?"options": (\[.*?\])' % field, sql)
    return [re.sub(r'^\d+ - ', '', o) for o in json.loads(found.group(1))]


# (título, ancho, lista desplegable, ayuda, ejemplo). * = obligatoria.
COLUMNS = [
    ('Nombre *', 32, None, 'El nombre con el que se presenta la entidad. Una entidad por fila.', 'EJEMPLO: Huerta comunitaria El Drago'),
    ('Tipo de entidad', 20, 'format', 'Elijan una opción de la lista.', 'Asociación'),
    ('Isla *', 16, 'isla', 'Si trabaja en todo el archipiélago, elijan «Canarias».', 'Tenerife'),
    ('Municipio', 26, 'municipio', 'Elijan antes la isla: la lista enseña solo sus municipios. Si se deja en blanco, sale en toda la isla.', 'La Orotava'),
    ('Descripción *', 55, None, 'Qué es y qué hace, en dos o tres frases. Escríbanla con sus palabras, sin copiar textos enteros.',
     'Huerta vecinal que recupera semillas locales y abre sus puertas los sábados para aprender a cultivar en compañía.'),
    ('Propósito', 40, None, 'Para qué lo hace, en una frase.', 'Que el barrio vuelva a cultivar parte de lo que come.'),
    ('Categoría 1', 22, 'category', 'De qué va. Hasta tres, de la lista.', 'Agricultura'),
    ('Categoría 2', 22, 'category', 'Otra categoría, si hace falta.', 'Medioambiente'),
    ('Categoría 3', 22, 'category', 'Otra categoría, si hace falta.', None),
    ('Actividad 1', 24, 'activity', 'Qué hace en el día a día. Hasta dos, de la lista.', 'Formación'),
    ('Actividad 2', 24, 'activity', 'Otra actividad, si hace falta.', 'Voluntariado'),
    ('Público 1', 22, 'audience', 'A quién se dirige. Hasta dos, de la lista.', 'Colectivos vecinales'),
    ('Público 2', 22, 'audience', 'Otro público, si hace falta.', 'Familias'),
    ('Ámbito', 16, 'territory', 'Hasta dónde llega su trabajo.', 'Municipio'),
    ('Etiquetas', 30, None, 'Palabras sueltas separadas por comas.', 'semillas, compost, huerta urbana'),
    ('Desde', 10, None, 'Año en que empezó, con cuatro cifras.', '2015'),
    ('Web', 30, None, 'Enlace completo.', 'https://ejemplo.org'),
    ('Instagram', 24, None, 'Enlace o usuario, por ejemplo @entidad.', '@ejemplo'),
    ('Facebook', 24, None, 'Enlace o usuario.', None),
    ('YouTube', 24, None, 'Enlace o usuario.', None),
    ('TikTok', 24, None, 'Enlace o usuario.', None),
    ('LinkedIn', 24, None, 'Enlace completo.', None),
    ('X', 24, None, 'Enlace o usuario.', None),
    ('Telegram', 24, None, 'Enlace o usuario público.', None),
    ('Mastodon', 24, None, 'Enlace completo.', None),
    ('Bluesky', 24, None, 'Enlace o usuario.', None),
    ('Logo', 34, None, 'Enlace a la imagen, no a la página: en su web, botón derecho sobre el logo → «Copiar dirección de la imagen». '
     'Si no se puede traer, se sube después en el panel.', 'https://ejemplo.org/logo.png'),
    ('Correo de contacto', 30, None, 'El que la entidad tenga publicado. No sale en el mapa: sirve para escribirle y que acepte, complete o elimine su ficha. '
     'Mejor uno general (info@…) que el de una persona.', 'hola@ejemplo.org'),
    ('Fuente *', 34, None, 'Enlace a la página de donde salió la información. Se le dirá a la entidad.', 'https://ejemplo.org/quienes-somos'),
    ('Notas internas', 34, None, 'Solo las ve el equipo. No sale en el mapa ni en el correo.', 'Fila inventada. Pueden dejarla: el panel no la importa.'),
]

FONT = 'Arial'
HEAD = PatternFill('solid', fgColor='0F5C6E')
MUST = PatternFill('solid', fgColor='B85C00')
SAMPLE = PatternFill('solid', fgColor='EEF4F5')

book = Workbook()
sheet = book.active
sheet.title = 'Entidades'
guide = book.create_sheet('Cómo rellenarlo')
lists = book.create_sheet('Listas')

# ---------- Listas ----------
LISTS = {'isla': list(MUNICIPIOS), **{f: options(f) for f in ('format', 'category', 'activity', 'audience', 'territory')}}
TITLES = {'isla': 'Isla', 'format': 'Tipo de entidad', 'category': 'Categoría', 'activity': 'Actividad', 'audience': 'Público', 'territory': 'Ámbito'}
ranges, col = {}, 0
for name, values in [*((TITLES[k], v) for k, v in LISTS.items()),
                     *((island, towns.split('|') if towns else []) for island, towns in MUNICIPIOS.items())]:
    col += 1
    letter = get_column_letter(col)
    lists.cell(1, col, name)
    for i, v in enumerate(values, 2):
        lists.cell(i, col, v)
    lists.column_dimensions[letter].width = 26
    if col <= len(LISTS):
        ranges[list(LISTS)[col - 1]] = f'Listas!${letter}$2:${letter}${len(values) + 1}'
first, last = get_column_letter(len(LISTS) + 1), get_column_letter(col)
# Los municipios de la isla de esta fila: su columna en «Listas», hasta el último relleno.
at = f'MATCH($C2,Listas!${first}$1:${last}$1,0)-1'
ranges['municipio'] = (f'OFFSET(Listas!${first}$2,0,{at},'
                       f'MAX(1,COUNTA(OFFSET(Listas!${first}$2,0,{at},60,1))),1)')

# ---------- Entidades ----------
for c, (title, width, source, help_text, sample) in enumerate(COLUMNS, 1):
    letter = get_column_letter(c)
    head = sheet.cell(1, c, title)
    head.font = Font(name=FONT, bold=True, color='FFFFFF')
    head.fill = MUST if title.endswith('*') else HEAD
    head.alignment = Alignment(vertical='center', wrap_text=True)
    sheet.column_dimensions[letter].width = width
    example = sheet.cell(2, c, sample)
    example.fill = SAMPLE
    example.font = Font(name=FONT, italic=True, color='5F665F')
    example.alignment = Alignment(vertical='top', wrap_text=True)
    for row in range(3, LAST_ROW + 1):
        cell = sheet.cell(row, c)
        cell.font = Font(name=FONT)
        cell.alignment = Alignment(vertical='top', wrap_text=True)
        cell.number_format = '@'
    # Excel corta el título a 32 caracteres y la ayuda a 255.
    rule = DataValidation(type='list' if source else None, formula1=ranges[source] if source else None, allow_blank=True)
    rule.showInputMessage, rule.promptTitle, rule.prompt = True, title[:32], help_text[:255]
    if source:
        rule.showErrorMessage, rule.errorStyle = True, 'warning'
        rule.errorTitle, rule.error = 'No está en la lista', 'El panel no reconocerá esta opción. ¿Dejarla así?'
    rule.add(f'{letter}2:{letter}{LAST_ROW}')
    sheet.add_data_validation(rule)
sheet.row_dimensions[1].height = 30
sheet.row_dimensions[2].height = 62
sheet.freeze_panes = 'B2'

# ---------- Cómo rellenarlo ----------
intro = [
    ('Fichas de oficio de Archipiélago Vivo', Font(name=FONT, bold=True, size=15, color='0F5C6E')),
    ('Rellenen la hoja «Entidades» a partir de la fila 3, una entidad por fila. La fila 2 es un ejemplo inventado: pueden dejarla o borrarla, porque el panel no la importa.', None),
    ('Las columnas naranjas, con asterisco, son obligatorias. Las demás pueden quedar en blanco.', None),
    ('Solo entidades y proyectos, no personas particulares. Y solo información que la propia entidad tenga publicada.', None),
    ('No hay columnas para lo que necesitan u ofrecen, ni para permisos: eso solo puede decirlo la entidad cuando acepte o complete su ficha.', None),
    ('Para subirlo: panel → Fichas de oficio → Excel relleno. Verán un ensayo con los avisos y los posibles duplicados, y nada se guarda hasta que pulsen «Importar».', None),
    ('Para corregir o completar fichas ya subidas, cambien este Excel y vuelvan a subirlo: el panel enseña qué cambia en cada una. Lo que dejen vacío no borra nada.', None),
    ('No cambien los títulos de las columnas ni el nombre de la hoja «Entidades».', None),
]
r = 1
for text, font in intro:
    guide.merge_cells(start_row=r, start_column=1, end_row=r, end_column=3)
    cell = guide.cell(r, 1, text)
    cell.font = font or Font(name=FONT)
    cell.alignment = Alignment(wrap_text=True, vertical='top')
    guide.row_dimensions[r].height = 24 if font else 32
    r += 1
r += 1
for c, text in enumerate(('Columna', 'Qué poner', 'Ejemplo'), 1):
    cell = guide.cell(r, c, text)
    cell.font, cell.fill = Font(name=FONT, bold=True, color='FFFFFF'), HEAD
for title, _, _, help_text, sample in COLUMNS:
    r += 1
    for c, text in enumerate((title, help_text, sample), 1):
        cell = guide.cell(r, c, text)
        cell.font = Font(name=FONT, bold=c == 1)
        cell.alignment = Alignment(wrap_text=True, vertical='top')
    guide.row_dimensions[r].height = 15 * max(1, -(-len(help_text) // 68), -(-len(sample or '') // 40))
for letter, width in zip('ABC', (22, 75, 45)):
    guide.column_dimensions[letter].width = width

for row in lists.iter_rows():
    for cell in row:
        cell.font = Font(name=FONT, bold=cell.row == 1)
lists.freeze_panes = 'A2'

guide.page_setup.orientation = 'landscape'
guide.page_setup.fitToWidth, guide.page_setup.fitToHeight = 1, 0
guide.sheet_properties.pageSetUpPr = PageSetupProperties(fitToPage=True)

book.save(ROOT / 'admin/plantilla-entidades.xlsx')
print('admin/plantilla-entidades.xlsx')
