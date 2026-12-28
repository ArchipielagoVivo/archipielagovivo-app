/*
 * ARCHIPIÉLAGO VIVO · PANEL · VIDEOPRESENTACIÓN PARA LA TV
 * Muestra el vídeo de la ficha en el editor, lee su duración con el
 * reproductor de YouTube (no hace falta clave de API) y explica si saldrá
 * en Archipiélago Vivo TV. Las reglas las aplica la vista tv_videos.
 */
const MAX_SECONDS = 305; // 5 minutos con margen; igual que en tv_videos
const YT = /^(?:https?:\/\/)?(?:www\.|m\.|music\.)?(?:youtu\.be\/|youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/))([A-Za-z0-9_-]{11})(?![A-Za-z0-9_-])/;

export const youtubeId = (url) => (String(url ?? '').trim().match(YT) || [])[1] || null;

export const parseDuration = (text) => {
  const m = String(text ?? '').trim().match(/^(\d{1,3}):([0-5]\d)$/);
  const s = m ? Number(m[1]) * 60 + Number(m[2]) : 0;
  return s > 0 ? s : null;
};
export const formatDuration = (s) => s ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : '';

let api = null;
function loadApi() {
  api ||= new Promise((resolve, reject) => {
    if (window.YT?.Player) { resolve(window.YT); return; }
    window.onYouTubeIframeAPIReady = () => resolve(window.YT);
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { api = null; s.remove(); reject(new Error('YouTube no responde')); };
    document.head.append(s);
  });
  return api;
}

export function initTv({ sb, esc, getSession }) {
  const box = document.querySelector('#ed-tv');
  const form = document.querySelector('#edit-form');
  let item = null;
  let consents = [];
  let shownVideo = null; // enlace que se está mostrando
  let player = null;
  let playerError = '';

  const $ = (sel) => box.querySelector(sel);
  const videoValue = () => String(form.elements['data.video']?.value || '').trim();
  const isPrivate = () => Boolean(form.querySelector('[name="private"][value="video"]:checked'));
  const granted = (test) => consents.some((c) => c.status === 'granted' && !c.withdrawn_at && test(c));
  const hasTvConsent = () => granted((c) => c.purpose === 'tv'
    || (['publication', 'youtube'].includes(c.purpose) && /archipiélago vivo tv/i.test(c.consent_text || '')));

  function stopPlayer() {
    try { player?.destroy(); } catch { /* el reproductor ya no estaba */ }
    player = null;
    playerError = '';
  }

  function status() {
    if (isPrivate()) return ['No saldrá: el vídeo está marcado como privado.', ''];
    if (playerError) return [playerError, 'err'];
    if (!hasTvConsent() && !$('[name="tv_consent"]')?.checked) {
      return ['No saldrá: falta su permiso para la TV. Pídeselo y márcalo aquí.', 'err'];
    }
    const seconds = parseDuration($('[name="tv_duration"]').value);
    if (!seconds) return ['Falta la duración. Dale a reproducir un momento y se rellena sola, o escríbela (minutos:segundos).', 'err'];
    if (seconds > MAX_SECONDS) return ['No saldrá: dura más de 5 minutos. Pide una versión más corta.', 'err'];
    return ['Saldrá en la TV cuando la ficha esté verificada.', 'ok'];
  }

  function refreshStatus() {
    const el = $('#tv-status');
    if (!el || !$('[name="tv_duration"]')) return;
    const [text, kind] = status();
    el.textContent = text;
    el.className = 'msg ' + kind;
  }

  async function startPlayer(id) {
    const holder = $('#tv-player');
    try {
      const YTApi = await loadApi();
      if (!holder.isConnected) return; // se cerró o se cambió de vídeo
      const read = () => {
        const seconds = Math.round(player?.getDuration?.() || 0);
        const input = $('[name="tv_duration"]');
        if (seconds > 0 && input && youtubeId(videoValue()) === id) {
          input.value = formatDuration(seconds);
          refreshStatus();
        }
      };
      player = new YTApi.Player(holder, {
        videoId: id,
        playerVars: { rel: 0, playsinline: 1 },
        events: {
          onReady: read,
          onStateChange: read,
          onError: (e) => {
            playerError = [101, 150].includes(e.data)
              ? 'No saldrá: quien subió el vídeo no permite verlo fuera de YouTube.'
              : 'No saldrá: YouTube no encuentra el vídeo o es privado allí.';
            refreshStatus();
          }
        }
      });
    } catch (err) {
      if (holder.isConnected) holder.textContent = `No se pudo cargar el vídeo (${err.message}).`;
    }
  }

  function render() {
    const url = videoValue();
    if (url === shownVideo) { refreshStatus(); return; }
    shownVideo = url;
    stopPlayer();
    box.hidden = !url;
    if (!url) { box.innerHTML = ''; return; }

    const id = youtubeId(url);
    if (!id) {
      const link = /^https?:\/\//i.test(url) ? `<a href="${esc(url)}" target="_blank" rel="noopener">Ver el vídeo</a>` : '';
      box.innerHTML = `<legend>Videopresentación en la TV</legend>
        <p class="hint">Este vídeo no está en YouTube, así que no saldrá solo en la TV. ${granted((c) => c.purpose === 'youtube')
    ? 'Tenemos permiso para subir una copia a nuestro canal: súbela y pega su enlace en el campo del vídeo.'
    : 'No tenemos permiso para subir una copia a nuestro canal: hay que pedírselo antes.'} ${link}</p>`;
      return;
    }

    const known = item?.tv_video_id === id ? item.tv_duration_seconds : null;
    box.innerHTML = `<legend>Videopresentación en la TV</legend>
      <div class="tv-box">
        <div class="tv-frame"><div id="tv-player"></div></div>
        <div>
          <label>Duración<input name="tv_duration" inputmode="numeric" placeholder="1:30" value="${esc(formatDuration(known))}"></label>
          ${hasTvConsent() ? '' : '<label class="check"><input type="checkbox" name="tv_consent"> Nos ha dado permiso para emitirlo en Archipiélago Vivo TV</label>'}
          <p id="tv-status" class="msg" role="status"></p>
        </div>
      </div>`;
    refreshStatus();
    startPlayer(id);
  }

  form.addEventListener('change', render);
  box.addEventListener('input', refreshStatus);

  return {
    async open(current) {
      item = current;
      consents = [];
      shownVideo = null;
      stopPlayer();
      box.hidden = true;
      box.innerHTML = '';
      if (item.id) {
        const { data } = await sb.from('consents').select('purpose,status,consent_text,withdrawn_at').eq('item_id', item.id);
        if (item !== current) return; // se abrió otra ficha mientras tanto
        consents = data || [];
      }
      render();
    },
    close() { item = null; shownVideo = null; stopPlayer(); box.innerHTML = ''; },
    // Lo que se guarda en la ficha.
    patch() {
      const id = youtubeId(videoValue());
      const input = $('[name="tv_duration"]');
      if (!id || !input || id !== youtubeId(shownVideo)) return {};
      const seconds = playerError ? null : parseDuration(input.value);
      return { tv_video_id: seconds ? id : null, tv_duration_seconds: seconds };
    },
    // Deja constancia del permiso que anotó el equipo.
    async saveConsent(itemId) {
      if (!$('[name="tv_consent"]')?.checked) return null;
      const row = {
        item_id: itemId, purpose: 'tv', status: 'granted', source: 'manual',
        recorded_by: getSession().user.email, notes: 'Permiso para la TV anotado desde el panel'
      };
      const { error } = await sb.from('consents').insert(row);
      if (!error) { consents.push(row); $('[name="tv_consent"]').closest('label').remove(); }
      return error;
    }
  };
}
