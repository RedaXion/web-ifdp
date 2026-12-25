// Shared helpers for IFDP Portals: Web Push Opt-In & Self Profile Modal
(function () {
  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  window.ifdpRegisterSW = async function () {
    if (!('serviceWorker' in navigator)) return null;
    try {
      return await navigator.serviceWorker.register('/sw.js');
    } catch (e) {
      console.warn('SW register notice:', e.message);
      return null;
    }
  };

  window.ifdpEnablePush = async function (btnEl) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      alert('Tu navegador no soporta notificaciones push. Prueba en Chrome, Edge o en iPhone añadiendo la app a la pantalla de inicio.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        alert('Debes permitir las notificaciones en el navegador para recibir avisos de listas y reuniones.');
        return;
      }
      const reg = await window.ifdpRegisterSW();
      if (!reg) throw new Error('No se pudo registrar Service Worker');
      const keyRes = await fetch('/api/push/public-key');
      const { publicKey } = await keyRes.json();
      if (!publicKey) throw new Error('Clave push no disponible todavía');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey)
        });
      }
      const saveRes = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ subscription: sub })
      });
      if (saveRes.ok) {
        if (btnEl) {
          btnEl.innerHTML = '<i class="ri-notification-3-fill"></i> Alertas Activas';
          btnEl.style.background = '#DCFCE7';
          btnEl.style.color = '#166534';
          btnEl.style.borderColor = '#86EFAC';
        }
        alert('¡Listo! Recibirás notificaciones de las listas semanales y recordatorios de reunión.');
      }
    } catch (err) {
      console.error(err);
      alert('No se pudieron activar las notificaciones: ' + err.message);
    }
  };

  window.ifdpCheckPushButton = async function (btnEl) {
    if (!btnEl || !('serviceWorker' in navigator) || !('PushManager' in window)) return;
    if (Notification.permission === 'granted') {
      const reg = await navigator.serviceWorker.getRegistration('/sw.js');
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        btnEl.innerHTML = '<i class="ri-notification-3-fill"></i> Alertas Activas';
        btnEl.style.background = '#DCFCE7';
        btnEl.style.color = '#166534';
        btnEl.style.borderColor = '#86EFAC';
      }
    }
  };

  // Self Profile Modal
  let currentProfilePhoto = null;
  let onProfileSavedCb = null;

  function ensureProfileModalDOM() {
    if (document.getElementById('ifdpSelfProfileModal')) return;
    const div = document.createElement('div');
    div.id = 'ifdpSelfProfileModal';
    div.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(15,23,42,0.58); backdrop-filter:blur(4px); z-index:2500; justify-content:center; align-items:center; padding:16px;';
    div.innerHTML = `
      <div style="background:#FFF; color:#0F172A; border-radius:20px; width:100%; max-width:500px; max-height:92vh; overflow-y:auto; padding:26px; box-shadow:0 24px 60px rgba(0,0,0,0.28); font-family:'Plus Jakarta Sans',system-ui,sans-serif;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
          <h3 style="font-size:1.2rem; font-weight:800; margin:0;">Mi Perfil de Hermandad</h3>
          <button type="button" onclick="window.ifdpCloseProfileModal()" style="background:none; border:none; font-size:1.5rem; cursor:pointer; color:#64748B;">&times;</button>
        </div>
        <div style="display:flex; align-items:center; gap:14px; margin-bottom:16px;">
          <img id="ifdpProfAvatarPreview" src="/images/avatar-lego-hombre.svg" style="width:68px; height:68px; border-radius:50%; object-fit:cover; border:2px solid #E2E8F0; background:#F8FAFC;">
          <div>
            <label style="display:inline-flex; align-items:center; gap:6px; padding:7px 14px; border-radius:999px; background:#0F172A; color:#FFF; font-size:0.8rem; font-weight:700; cursor:pointer;">
              <i class="ri-camera-line"></i> Subir Foto
              <input type="file" id="ifdpProfPhotoInput" accept="image/*" style="display:none;">
            </label>
            <div style="font-size:0.75rem; color:#64748B; margin-top:4px;">Opcional · Se usa en tu ficha e iglesia</div>
          </div>
        </div>
        <form id="ifdpSelfProfileForm">
          <div style="margin-bottom:11px;">
            <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px;">Nombre Completo</label>
            <input id="ifdpProfNombre" type="text" required style="width:100%; padding:10px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;">
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:11px;">
            <div>
              <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px;">RUT</label>
              <input id="ifdpProfRut" type="text" placeholder="12.345.678-9" style="width:100%; padding:10px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;">
            </div>
            <div>
              <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px;">Teléfono</label>
              <input id="ifdpProfTelefono" type="text" placeholder="+56 9..." style="width:100%; padding:10px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;">
            </div>
          </div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:11px;">
            <div>
              <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px;">Edad</label>
              <input id="ifdpProfEdad" type="number" min="1" max="120" style="width:100%; padding:10px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;">
            </div>
            <div>
              <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px;">Sexo</label>
              <select id="ifdpProfSexo" style="width:100%; padding:10px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit; background:#FFF;">
                <option value="M">Masculino</option>
                <option value="F">Femenino</option>
              </select>
            </div>
          </div>
          <div style="margin-bottom:11px;">
            <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px;">Dirección</label>
            <input id="ifdpProfDireccion" type="text" placeholder="Ej: Las Heras 460, San Felipe" style="width:100%; padding:10px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;">
          </div>
          <div style="margin-bottom:16px;">
            <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px;">Email</label>
            <input id="ifdpProfEmail" type="email" style="width:100%; padding:10px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;">
          </div>
          <div style="display:flex; justify-content:flex-end; gap:10px;">
            <button type="button" onclick="window.ifdpCloseProfileModal()" style="padding:10px 18px; border-radius:999px; border:1.5px solid #E2E8F0; background:#FFF; font-weight:700; cursor:pointer;">Cancelar</button>
            <button type="submit" style="padding:10px 20px; border-radius:999px; border:none; background:#0F172A; color:#FFF; font-weight:700; cursor:pointer;">Guardar Perfil</button>
          </div>
        </form>
      </div>
    `;
    document.body.appendChild(div);

    document.getElementById('ifdpProfPhotoInput').addEventListener('change', (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          const size = 240;
          canvas.width = size; canvas.height = size;
          const ctx = canvas.getContext('2d');
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          currentProfilePhoto = canvas.toDataURL('image/jpeg', 0.82);
          document.getElementById('ifdpProfAvatarPreview').src = currentProfilePhoto;
        };
        img.src = ev.target.result;
      };
      reader.readAsDataURL(file);
    });

    document.getElementById('ifdpSelfProfileForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const payload = {
        nombre: document.getElementById('ifdpProfNombre').value.trim(),
        rut: document.getElementById('ifdpProfRut').value.trim(),
        telefono: document.getElementById('ifdpProfTelefono').value.trim(),
        edad: document.getElementById('ifdpProfEdad').value ? Number(document.getElementById('ifdpProfEdad').value) : null,
        sexo: document.getElementById('ifdpProfSexo').value,
        direccion: document.getElementById('ifdpProfDireccion').value.trim(),
        email: document.getElementById('ifdpProfEmail').value.trim(),
        fotoUrl: currentProfilePhoto
      };
      const res = await fetch('/api/me/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(payload)
      });
      if (res.ok) {
        const data = await res.json();
        window.ifdpCloseProfileModal();
        if (onProfileSavedCb) onProfileSavedCb(data.user);
      } else {
        const err = await res.json().catch(() => ({}));
        alert(err.error || 'Error al guardar el perfil.');
      }
    });
  }

  window.ifdpOpenProfileModal = function (user, cb) {
    ensureProfileModalDOM();
    onProfileSavedCb = cb || null;
    currentProfilePhoto = user.fotoUrl || null;
    document.getElementById('ifdpProfNombre').value = user.nombre || '';
    document.getElementById('ifdpProfRut').value = user.rut || '';
    document.getElementById('ifdpProfTelefono').value = user.telefono || '';
    document.getElementById('ifdpProfEdad').value = user.edad || '';
    document.getElementById('ifdpProfSexo').value = user.sexo === 'F' ? 'F' : 'M';
    document.getElementById('ifdpProfDireccion').value = user.direccion || '';
    document.getElementById('ifdpProfEmail').value = user.email || '';
    const fallbackAvatar = user.sexo === 'F' ? '/images/avatar-lego-mujer.svg' : '/images/avatar-lego-hombre.svg';
    document.getElementById('ifdpProfAvatarPreview').src = user.fotoUrl || fallbackAvatar;
    document.getElementById('ifdpSelfProfileModal').style.display = 'flex';
  };

  window.ifdpCloseProfileModal = function () {
    const el = document.getElementById('ifdpSelfProfileModal');
    if (el) el.style.display = 'none';
  };

  // Auto-register SW quietly
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => window.ifdpRegisterSW());
  } else {
    window.ifdpRegisterSW();
  }
})();
