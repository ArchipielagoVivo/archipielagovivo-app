# Guía de funcionamiento de Archipiélago Vivo

Las entidades y personas se inscriben solas, el equipo revisa cada ficha y las entidades verificadas anuncian sus actividades sin esperar aprobación. La primera parte de esta guía es para quien tiene ficha o quiere tenerla. La segunda es para el equipo que usa el panel.

## A dónde ir

| Quiero… | Página | Hace falta |
| --- | --- | --- |
| Ver quién está en el mapa | [Mapa](https://archipielagovivo.org/map/) | Nada |
| Inscribir a una persona o entidad | [Inscripción](https://archipielagovivo.org/inscripcion/) | Un correo |
| Cambiar mi ficha | [Mi ficha](https://archipielagovivo.org/mi-ficha/) | El correo de contacto de la ficha |
| Anunciar una actividad | [Mi ficha](https://archipielagovivo.org/mi-ficha/?para=actividad) | Ser una entidad verificada |
| Ver qué actividades hay | [Agenda](https://archipielagovivo.org/agenda.html) | Nada |
| Recibir el boletín o entrar en Telegram sin tener ficha | [Boletín y comunidad](https://archipielagovivo.org/boletin/) | Un correo |
| Revisar fichas, eventos y difusión | [Panel](https://archipielagovivo.org/admin/) | Ser del equipo |

Ni en «Mi ficha» ni en el panel hay contraseñas. Se escribe el correo, llega un enlace y se entra con él.

## El recorrido de una ficha

La ficha se ve desde el primer momento y el equipo la revisa después.

```mermaid
flowchart TD
  A["Inscripción<br>La envía la entidad o persona"] --> B["Pendiente<br>Ya está en el mapa, con marca"]
  B -->|el equipo verifica| C["Verificada<br>En el mapa, sin marca"]
  B -->|el equipo la devuelve| F["Pendiente de corregir<br>Sigue en el mapa"]
  F -->|la corrigen| B
  B -->|el equipo la retira| D["Oculta o rechazada<br>No sale en el mapa"]
  C -->|cambian datos| E["Cambios por revisar<br>Se ve la versión anterior"]
  E -->|se revisa| C
```

Si los cambios no se aprueban, sigue la versión anterior.

Una ficha verificada puede anunciar actividades si es de una entidad. Las actividades no pasan por esta revisión: salen en la agenda al publicarlas.

## Parte 1. Para entidades y personas del mapa

### Inscribirse

La ficha aparece en el mapa nada más enviarla, con la marca «Pendiente de verificación». La marca se quita cuando el equipo la revisa.

1. Abran [Inscripción](https://archipielagovivo.org/inscripcion/) y elijan si es una persona o una entidad.
2. En «Lo básico», pongan el nombre, la isla y, si quieren, el municipio y una imagen. La imagen necesita al menos 300 píxeles de lado, y se ve mejor a partir de 600.
3. Cuenten qué es, qué hace, qué necesita y qué ofrece. Lo que no quieran contestar pueden dejarlo en blanco.
4. Añadan la web, las redes y, si tienen, un vídeo de presentación de 5 minutos como máximo.
5. En «Tus datos y permisos», escriban su correo y marquen qué datos pueden publicarse. Lo que no marquen queda privado.
6. Acepten los permisos necesarios y pulsen «Enviar inscripción». Al terminar verán el código de la ficha.

⚠️ El correo de ese último paso no se publica, pero es la llave de la ficha: con él se entra después a cambiarla. Usen uno al que vayan a seguir teniendo acceso.

El nombre, el tipo y la isla se publican siempre. El boletín y la comunidad de Telegram son opcionales: al inscribirse se contesta sí o no a cada uno, y se puede cambiar después en «Mi ficha».

Al participar se aceptan las [normas de la comunidad](https://archipielagovivo.org/normas.html).

### Cambiar la ficha

1. Entren en [Mi ficha](https://archipielagovivo.org/mi-ficha/) y escriban el correo de contacto con el que se inscribieron.
2. Abran el enlace que les llega.
3. Elijan «Modificar la ficha», cambien lo que quieran y guarden. Con un mismo correo se pueden llevar varias fichas.

| Qué cambian | Cuándo se ve |
| --- | --- |
| Un dato de una ficha verificada | Cuando el equipo lo aprueba. Hasta entonces sigue la versión anterior |
| Un dato de una ficha aún sin verificar | Al momento |
| Borrar un dato o hacerlo privado | Al momento |
| Retirar el permiso de publicación | Al momento: la ficha deja de verse en el mapa |

Hay dos cosas que solo cambia el equipo: el correo de contacto y el punto exacto en el mapa. Para eso, escriban a <hola@archipielagovivo.org>.

Al terminar la inscripción, o al guardar cambios, sale una pregunta opcional: si ha sido fácil y qué ha costado o faltaba. No se guarda quién contesta.

### Si el equipo pide una corrección

Llega un correo con las observaciones y un enlace a «Mi ficha», donde también se leen. La ficha sigue en el mapa como «Pendiente de corregir». Al guardar los cambios, vuelve al equipo para que la revise.

### Dejar de salir en el mapa

En «Mi ficha», apaguen el permiso de publicación en el último paso y guarden. La ficha deja de verse enseguida y pueden volver a encenderlo cuando quieran. Para que se borren también los datos, pídanlo por correo al equipo.

### Anunciar una actividad

Pueden anunciar las entidades verificadas que se ven en el mapa. Las fichas de personas no pueden por ahora. La agenda anuncia y enlaza: no gestiona reservas ni pagos.

1. Entren en [Mi ficha](https://archipielagovivo.org/mi-ficha/?para=actividad), elijan «Anunciar actividades» y pulsen «Añadir una actividad».
2. Pongan título, tipo, tema y día. Las horas son opcionales. Puede durar un día, varios o no tener fecha de fin.
3. Elijan si es presencial, online o híbrida. Si es presencial o híbrida, hacen falta la isla y una dirección o punto de encuentro.
4. Indiquen el coste y, si lo hay, el enlace para apuntarse. El cartel es opcional.
5. Pulsen «Publicar». Sale en la agenda al momento, sin aprobación previa.

⚠️ La dirección, el punto del mapa y el contacto que pongan en una actividad los ve todo el mundo.

También pueden empezar desde el mapa. Si ya han entrado en «Mi ficha» en ese mismo navegador, verán «Añadir actividad»: pulsan el sitio y el formulario se abre con el lugar puesto.

En cada actividad tienen estas opciones:

- **Cambiar:** corrige los datos. En una actividad que ya pasó se puede corregir todo menos el día.
- **Copiar en otra fecha:** sirve para repetirla. La imagen hay que volver a ponerla.
- **Cancelar o aplazar:** sigue en la agenda con una banda de «Cancelado» o «Aplazado» sobre la imagen, y pueden poner el motivo. Cuando sepan la fecha nueva, pónganla en «Cambiar». Es mejor que borrarla, porque así se avisa a quienes la siguen.
- **Borrar:** desaparece de la agenda.

**Mandar una novedad** avisa a quienes siguen la actividad. Cualquiera puede seguirla con el botón «Seguir por Telegram», en su página de la agenda. La novedad tiene dos partes:

- **Novedad, para todo el mundo:** se ve en la actividad, en la agenda.
- **Solo para quienes la siguen (opcional):** por ejemplo, un teléfono de contacto. No sale en la web.

Todo llega en un solo mensaje de Telegram, con el nombre de la actividad. Se pueden mandar hasta cinco novedades al día por actividad. Verán cuántas personas la siguen, pero no quiénes son.

Al día siguiente de terminar, el bot pregunta a quienes la seguían si fueron y qué les pareció, con una nota de 1 a 5 y un comentario opcional. El resultado sale en la actividad, en «Mi ficha», como «Qué tal fue». Es privado: solo lo ven la entidad y el equipo, sin nombres. El bot no pregunta por las canceladas, las aplazadas ni las que no tienen fecha de fin.

Las actividades pasadas se quedan en el calendario. Si el equipo oculta una, la verán como retirada, y aunque la cambien seguirá oculta hasta que el equipo la vuelva a publicar.

### Si el equipo añadió su entidad sin que se inscribieran

El equipo añade algunas entidades «de oficio», con información que ya era pública. Se distinguen por el icono de Archipiélago Vivo. Mientras la entidad no responde, solo se publican el nombre, el tipo, la categoría, la descripción, la isla y el municipio, la imagen y un enlace a su web o a una red.

Pueden aceptarla, completarla o eliminarla desde el enlace que reciban por correo o por mensaje o, en el mapa, desde «¿Es suya esta entidad?», al final de la ficha.

- **Al aceptarla o completarla,** la ficha pasa a ser suya y queda pendiente de verificar.
- **Al eliminarla desde el enlace del correo,** se borra y no se vuelve a añadir.
- **Al pedir que se elimine desde un enlace recibido por mensaje,** la ficha se oculta y el equipo decide. Ese enlace vale 15 días.
- **Si la entidad no reconoce o no tiene un correo en la ficha,** dejan el suyo y lo confirman. Puede que tengan que poner un código en su web o en una red para demostrar que es suya.

### Participar sin tener ficha

En [Boletín y comunidad](https://archipielagovivo.org/boletin/) se elige el boletín, la comunidad de Telegram o las dos cosas, y se confirma desde el correo. El boletín sale cada dos semanas y todos los envíos llevan un enlace para darse de baja. La invitación al grupo de Telegram es privada: no la publiquen.

## Parte 2. Para el equipo

### Entrar y dar acceso

Se entra en el [panel](https://archipielagovivo.org/admin/) con el correo y el enlace que llega. Abran el enlace en el mismo navegador en el que lo pidieron.

Cada menú tiene su propia dirección, por ejemplo [Agenda](https://archipielagovivo.org/admin/#/agenda). Al recargar la página se sigue en el mismo menú, y pueden guardar la dirección en favoritos o pasársela a otra persona del equipo.

Para sumar a alguien al equipo:

1. La persona entra una vez al panel con su correo. Verá «Aún no tienes acceso», y es normal.
2. Alguien de administración abre «Equipo», escribe ese correo, elige el rol y pulsa «Dar acceso».
3. La persona recarga la página.

Para cambiar un rol, se vuelve a escribir el mismo correo con el rol nuevo. El panel no tiene botón para quitar a alguien del equipo.

| Qué se puede hacer | Agenda | Verificador/a | Administración |
| --- | --- | --- | --- |
| Crear, cambiar, ocultar y borrar eventos | Sí | Sí | Sí |
| Revisar, editar y ocultar fichas | No | Sí | Sí |
| Ver correos, teléfonos y suscriptores | No | Sí | Sí |
| Difusión y blog | No | Sí | Sí |
| Fichas de oficio, fusionar y eliminar fichas | No | No | Sí |
| Tipos, ajustes, ubicaciones y dar acceso | No | No | Sí |

### Revisar una ficha nueva

El equipo recibe un correo por cada inscripción. Las pendientes están en «Por verificar».

1. Abran la ficha y comprueben que la entidad o persona existe, que los datos encajan con su web o sus redes y que la imagen se ve bien.
2. Miren qué está marcado en «Datos que pueden publicarse en la ficha del mapa». Lo no marcado es privado y no debe hacerse público sin preguntar.
3. Corrijan lo necesario y elijan:
   - **Verificar y publicar:** quita la marca de pendiente y prepara la bienvenida en redes.
   - **Guardar:** conserva los cambios sin verificar.
   - **Devolver para corregir…:** manda sus observaciones por correo a quien lleva la ficha. Sigue en el mapa como «Pendiente de corregir» y vuelve a «Por verificar» cuando la cambie.
   - **Ocultar ficha:** la quita del mapa. Se puede volver a mostrar.
   - **Rechazar ficha:** no aparece en el mapa. Si su responsable la corrige, vuelve a «Por verificar».

Las «Notas internas de verificación» solo las ve el equipo. Al verificar, ocultar o rechazar no sale ningún correo. Si hay algo que corregir, usen «Devolver para corregir…».

### Revisar cambios en una ficha verificada

Aparecen en «Por verificar» con la etiqueta «Cambios por revisar». Al abrir la ficha se ve cada dato antes y después. Elijan «Aprobar cambios» o «No aprobar» y, si hace falta, dejen una nota: la lee quien lleva la ficha. Mientras tanto, el mapa enseña la versión anterior.

### Buscar, completar y eliminar fichas

«Todas» enseña una tabla con el contacto, los permisos y la imagen de cada ficha. Se puede filtrar, por ejemplo, por «Sin imagen», y subir o pegar allí mismo la que falta.

Los enlaces y teléfonos mal escritos se avisan en rojo, en la tabla y al abrir la ficha. Para verlos juntos, filtren por «Con enlaces o teléfonos que no funcionan». El panel mira cómo están escritos; no comprueba si la página sigue abierta.

Con «+ Añadir a mano» se crea una ficha desde el panel. ⚠️ Al guardarla queda anotado que hay permiso para publicarla, así que háganlo solo si la persona o la entidad lo ha dado.

Solo se elimina para siempre una ficha que ya está oculta, archivada o rechazada, y solo lo hace administración. ⚠️ Eliminar no se puede deshacer. Ante la duda, oculten.

### Llevar la agenda

Esta parte es también para quien tiene el rol «Agenda». Las entidades verificadas publican solas. El equipo añade lo de quienes no están en el mapa y corrige lo que haga falta.

Para añadir un evento:

1. En «Agenda», pulsen «+ Nuevo evento».
2. Peguen el enlace del evento y pulsen «Leer», o suban el cartel y pulsen «Leer el cartel». Los dos pasos son opcionales y rellenan solo lo que esté vacío.
3. Revisen todo lo marcado con «Revisar», sobre todo el día, el año y la isla. La lectura automática se equivoca a veces.
4. En «Organiza», elijan la entidad del mapa o «No está en el mapa: escribir su nombre». En ese segundo caso hace falta el cartel o un enlace público.
5. Pulsen «Publicar». Sale al momento. Si es de alguien que no está en el mapa, pondrá «Añadido por el equipo de Archipiélago Vivo».
6. Si se repite, usen «Añadir otra fecha»: copia todo, también el cartel, menos el día.

⚠️ No pongan el nombre, el teléfono ni el correo de una persona particular si no están publicados en la convocatoria.

En cada evento pueden usar «Cambiar», «Cancelar o aplazar», «Mandar una novedad», «Ocultar» o «Borrar». Si lo ocultan, pueden escribir una nota para la entidad. Ocultar se puede deshacer y borrar no.

Cada actividad sale también en el grupo «Agenda y actividades» de Telegram cuando lleva unos 10 minutos sin cambios. Si después cambia el día, la hora o el lugar, el mensaje se corrige y se avisa en el grupo.

### Dar la bienvenida en redes

Al verificar por primera vez una ficha con permiso de publicación, se prepara su bienvenida en «Difusión». No sale nada hasta que alguien la aprueba.

1. Abran «Difusión» y lean el texto. Pueden cambiarlo ahí mismo.
2. Pulsen «Ver cómo queda en cada red» para comprobar el texto y las menciones.
3. Dejen la hora propuesta o cámbienla, y pulsen «Aprobar». También está «Publicar ahora».
4. Si no quieren publicarla, pulsen «Descartar».

Las aprobadas salen solas a partir de su hora, con al menos 15 minutos entre una y otra.

### Preparar el boletín

Cada dos semanas se crea en Brevo, el servicio de correo, un borrador con las fichas nuevas y las próximas actividades. **No se envía solo:** alguien lo revisa y lo manda desde Brevo.

Para añadir una carta al principio, administración la escribe en «Ajustes» y pulsa «Ver cómo queda». Con «Guardar y rehacer el borrador de Brevo» se vuelve a escribir el mismo borrador. ⚠️ Al rehacerlo se pierde lo que se haya cambiado a mano en Brevo.

### Añadir entidades de oficio

Lo hace administración, y solo con entidades, nunca con personas particulares, y con información que ellas mismas hayan publicado.

1. En «Fichas de oficio», descarguen el Excel de ejemplo y rellénenlo, una entidad por fila. El enlace de donde sale la información es obligatorio.
2. Suban el archivo y lean el ensayo: avisa de duplicados y de logos que no se pueden traer. Nada se guarda hasta pulsar «Importar».
3. Cuando quieran escribirles, marquen las entidades y pulsen «Ver el correo antes de enviarlo». Se manda un solo correo por entidad.
4. Si no hay correo pero sí una red, usen «Enlace»: da un enlace y un mensaje para copiar y mandárselo. Vale 15 días y se puede anular o alargar.
5. Miren «Peticiones por decidir». Ahí están quienes dicen que una ficha es suya o piden quitarla. Si dan un código, comprueben que la web o la red donde está es de verdad de la entidad.

Para corregirlas, cambien el Excel y vuelvan a subirlo. Una celda vacía no borra nada. Mientras la entidad no responde, solo se publican sus datos básicos; el resto queda guardado como privado.

### Publicar en el blog

En «Blog», pulsen «+ Nueva entrada», escriban y miren la «Vista previa». «Guardar» la deja como borrador y «Publicar» la saca en la web. Con una fecha futura, sale sola ese día.

### Pasar un vídeo a la TV

Al abrir una ficha con un vídeo de YouTube, el panel dice si saldrá en [Archipiélago Vivo TV](https://tv.archipielagovivo.org/) y, si no, por qué. Hace falta que la ficha esté verificada, que el vídeo dure 5 minutos como máximo y que haya permiso. Si no está en YouTube, el panel indica si hay permiso para subir una copia al canal.

### Leer la encuesta de los formularios

«Encuesta» reúne lo que contestan al inscribirse y al cambiar la ficha, por separado, con sus comentarios. No dice quién contesta, solo el mes. Quien deja el formulario a medias no llega a la pregunta. Administración puede quitar una respuesta.

## Problemas frecuentes

| Qué pasa | Qué hacer |
| --- | --- |
| No llega el enlace para entrar | Miren en correo no deseado y esperen unos minutos. Si se piden muchos seguidos, hay que esperar para pedir otro |
| «Ese enlace ha caducado o ya se usó» | Pidan otro en la misma página |
| «Este correo no es el de contacto de ninguna ficha» | Prueben con otro correo. Si no recuerdan cuál era, escriban al equipo con el nombre de la ficha |
| Cambié mi ficha y en el mapa sigue igual | Está verificada y el equipo aún no ha aprobado el cambio. En «Mi ficha» sale como pendiente |
| No puedo anunciar actividades | La ficha tiene que ser de una entidad, estar verificada y verse en el mapa |
| La imagen no se admite | Suban una de al menos 300 píxeles de lado, en JPG, PNG o WebP |
| No me deja publicar una actividad online | Si el enlace se da al apuntarse, hace falta un enlace de inscripción o un contacto |
| Equipo: «Alguien ha cambiado esta ficha mientras la tenían abierta» | Cierren la ficha, vuelvan a abrirla y repitan el cambio |
| Equipo: un enlace de Facebook o Instagram no se lee | Suele pasar. Suban el cartel o rellenen a mano; el enlace se conserva |
| Equipo: una bienvenida aprobada no ha salido | Comprueben su hora. Si falta la imagen de la ficha, puede esperar hasta 30 minutos. En «Con error» se ve si ha fallado |

Si nada de esto lo resuelve, escriban a <hola@archipielagovivo.org> con el nombre de la ficha o de la actividad y lo que estaban haciendo.
