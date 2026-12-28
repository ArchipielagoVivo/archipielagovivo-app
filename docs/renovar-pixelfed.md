# Renovar la clave de Pixelfed

La clave de Pixelfed (`PIXELFED_TOKEN`) dura 365 días. El servidor que
usamos no permite crear claves personales desde sus ajustes, así que se
saca con una aplicación OAuth propia. Se tarda unos diez minutos.

No escriban nunca la clave, el Client ID ni el Client Secret en este
repositorio, en un issue ni en un PR.

## 1. La aplicación OAuth (solo la primera vez)

En el servidor de Pixelfed, con la cuenta del proyecto: **Ajustes →
Aplicaciones → Crear nuevo cliente OAuth**.

- Nombre: el que quieran.
- Redirect URL: `http://localhost/codigo`
- Permisos: solo **Write**.

Guarden el **Client ID** y el **Client Secret** en un sitio seguro (un
gestor de contraseñas). Para renovar se reutiliza la misma aplicación.

## 2. Pedir el código

Con la sesión abierta en el servidor, abran en el navegador (cambiando
`SERVIDOR` y `CLIENT_ID`):

```
https://SERVIDOR/oauth/authorize?client_id=CLIENT_ID&redirect_uri=http://localhost/codigo&response_type=code&scope=write
```

Acepten. El navegador irá a `http://localhost/codigo?code=…` y mostrará un
error de página: es normal. Copien de la barra de direcciones todo lo que
va después de `code=`. Ese código caduca en unos minutos.

## 3. Canjear el código por la clave

En su ordenador, en PowerShell (cambiando los cuatro valores):

```powershell
$r = Invoke-RestMethod -Method Post -Uri "https://SERVIDOR/oauth/token" -Body @{
  grant_type    = "authorization_code"
  client_id     = "CLIENT_ID"
  client_secret = "CLIENT_SECRET"
  redirect_uri  = "http://localhost/codigo"
  code          = "CODIGO"
}
$r.access_token | Set-Clipboard
"Clave copiada. Caduca en $([math]::Round($r.expires_in / 86400)) días."
```

La clave queda copiada en el portapapeles, sin mostrarse en pantalla.

## 4. Guardarla y desplegar

1. GitHub → **Settings → Secrets and variables → Actions →
   `PIXELFED_TOKEN`** → *Update secret* y pegar.
2. **Actions → Desplegar Supabase → Run workflow**.
3. Pulsar **Ya está hecho** en el último correo de aviso y poner la nueva
   fecha de caducidad (dentro de 365 días).
4. Opcional: en el servidor, **Ajustes → Aplicaciones**, revocar la clave
   antigua.
