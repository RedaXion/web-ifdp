// Shared helpers for IFDP Portals: Web Push Opt-In, Self Profile (with Emergency Contact) & Private Chats
(function () {
  function escS(s) {
    return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) outputArray[i] = rawData.charCodeAt(i);
    return outputArray;
  }

  window.ifdpRegisterSW = async function () {
    if (!('serviceWorker' in navigator)) return null;
    try { return await navigator.serviceWorker.register('/sw.js'); } catch { return null; }
  };

  window.ifdpEnablePush = async function (btnEl) {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      alert('Tu navegador no soporta notificaciones push. Prueba en Chrome, Edge o en iPhone añadiendo la app a la pantalla de inicio.');
      return;
    }
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') {
        alert('Debes permitir las notificaciones en el navegador para recibir avisos.');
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
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ subscription: sub })
      });
      if (saveRes.ok) {
        if (btnEl) {
          btnEl.innerHTML = '<i class="ri-notification-3-fill"></i> Alertas Activas';
          btnEl.style.background = '#DCFCE7'; btnEl.style.color = '#166534'; btnEl.style.borderColor = '#86EFAC';
        }
        alert('¡Listo! Recibirás notificaciones de turnos, listas y reuniones.');
      }
    } catch (err) {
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
        btnEl.style.background = '#DCFCE7'; btnEl.style.color = '#166534'; btnEl.style.borderColor = '#86EFAC';
      }
    }
  };

  let currentProfilePhoto = null;
  let onProfileSavedCb = null;
  let activeChatPeerId = null;

  function ensureProfileModalDOM() {
    if (document.getElementById('ifdpSelfProfileModal')) return;
    const div = document.createElement('div');
    div.id = 'ifdpSelfProfileModal';
    div.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(15,23,42,0.58); backdrop-filter:blur(4px); z-index:2500; justify-content:center; align-items:center; padding:16px;';
    div.innerHTML = `
      <div style="background:#FFF; color:#0F172A; border-radius:20px; width:100%; max-width:560px; max-height:92vh; overflow-y:auto; padding:24px; box-shadow:0 24px 60px rgba(0,0,0,0.28); font-family:'Plus Jakarta Sans',system-ui,sans-serif;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
          <h3 style="font-size:1.18rem; font-weight:800; margin:0;">Mi Perfil &amp; Mensajes</h3>
          <button type="button" onclick="window.ifdpCloseProfileModal()" style="background:none; border:none; font-size:1.5rem; cursor:pointer; color:#64748B;">&times;</button>
        </div>
        <div style="display:flex; gap:6px; background:#F1F5F9; padding:4px; border-radius:999px; margin-bottom:16px;">
          <button type="button" id="ifdpTabProf" onclick="window.ifdpSwitchProfTab('prof')" style="flex:1; border:none; padding:8px; border-radius:999px; font-weight:800; font-size:0.84rem; cursor:pointer; background:#0F172A; color:#FFF;">Mis Datos</button>
          <button type="button" id="ifdpTabChat" onclick="window.ifdpSwitchProfTab('chat')" style="flex:1; border:none; padding:8px; border-radius:999px; font-weight:800; font-size:0.84rem; cursor:pointer; background:transparent; color:#475569;">Chats Privados</button>
        </div>

        <div id="ifdpProfPane">
          <div style="display:flex; align-items:center; gap:14px; margin-bottom:14px;">
            <img id="ifdpProfAvatarPreview" src="/images/avatar-lego-hombre.svg" style="width:66px; height:66px; border-radius:50%; object-fit:cover; border:2px solid #E2E8F0; background:#F8FAFC;">
            <div>
              <label style="display:inline-flex; align-items:center; gap:6px; padding:7px 14px; border-radius:999px; background:#0F172A; color:#FFF; font-size:0.8rem; font-weight:700; cursor:pointer;">
                <i class="ri-camera-line"></i> Subir Foto
                <input type="file" id="ifdpProfPhotoInput" accept="image/*" style="display:none;">
              </label>
              <div style="font-size:0.74rem; color:#64748B; margin-top:4px;">Opcional · Si no subes foto se usa un avatar</div>
            </div>
          </div>
          <form id="ifdpSelfProfileForm">
            <div style="margin-bottom:10px;">
              <label style="display:block; font-size:0.78rem; font-weight:700; margin-bottom:4px;">Nombre Completo</label>
              <input id="ifdpProfNombre" type="text" required style="width:100%; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;">
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
              <div><label style="display:block; font-size:0.78rem; font-weight:700; margin-bottom:4px;">RUT</label><input id="ifdpProfRut" type="text" placeholder="12.345.678-9" style="width:100%; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;"></div>
              <div><label style="display:block; font-size:0.78rem; font-weight:700; margin-bottom:4px;">Teléfono</label><input id="ifdpProfTelefono" type="text" placeholder="+56 9..." style="width:100%; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;"></div>
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
              <div><label style="display:block; font-size:0.78rem; font-weight:700; margin-bottom:4px;">Edad</label><input id="ifdpProfEdad" type="number" min="1" max="120" style="width:100%; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;"></div>
              <div><label style="display:block; font-size:0.78rem; font-weight:700; margin-bottom:4px;">Sexo</label><select id="ifdpProfSexo" style="width:100%; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:10px; background:#FFF;"><option value="M">Masculino</option><option value="F">Femenino</option></select></div>
            </div>
            <div style="margin-bottom:10px;">
              <label style="display:block; font-size:0.78rem; font-weight:700; margin-bottom:4px;">Dirección</label>
              <input id="ifdpProfDireccion" type="text" style="width:100%; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;">
            </div>
            <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px; background:#FFF7ED; padding:10px; border-radius:10px; border:1px solid #FED7AA;">
              <div><label style="display:block; font-size:0.76rem; font-weight:700; color:#9A3412; margin-bottom:4px;">Contacto de Emergencia</label><input id="ifdpProfEmergNom" type="text" placeholder="Nombre familiar" style="width:100%; padding:8px 10px; border:1.5px solid #FED7AA; border-radius:8px; font-family:inherit;"></div>
              <div><label style="display:block; font-size:0.76rem; font-weight:700; color:#9A3412; margin-bottom:4px;">Tel. Emergencia</label><input id="ifdpProfEmergTel" type="text" placeholder="+56 9..." style="width:100%; padding:8px 10px; border:1.5px solid #FED7AA; border-radius:8px; font-family:inherit;"></div>
            </div>
            <div style="margin-bottom:14px;">
              <label style="display:block; font-size:0.78rem; font-weight:700; margin-bottom:4px;">Email</label>
              <input id="ifdpProfEmail" type="email" style="width:100%; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:10px; font-family:inherit;">
            </div>
            <div style="display:flex; justify-content:flex-end; gap:10px;">
              <button type="button" onclick="window.ifdpCloseProfileModal()" style="padding:9px 16px; border-radius:999px; border:1.5px solid #E2E8F0; background:#FFF; font-weight:700; cursor:pointer;">Cerrar</button>
              <button type="submit" style="padding:9px 18px; border-radius:999px; border:none; background:#0F172A; color:#FFF; font-weight:700; cursor:pointer;">Guardar Perfil</button>
            </div>
          </form>
        </div>

        <div id="ifdpChatPane" style="display:none;">
          <div style="margin-bottom:10px;">
            <label style="display:block; font-size:0.78rem; font-weight:700; margin-bottom:4px;">Conversar con hermano / líder:</label>
            <select id="ifdpChatPeerSelect" onchange="window.ifdpLoadPrivateChat(this.value)" style="width:100%; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:10px; background:#FFF; font-weight:600;"></select>
          </div>
          <div id="ifdpChatMessages" style="height:260px; overflow-y:auto; background:#F8FAFC; border:1px solid #E2E8F0; border-radius:12px; padding:12px; margin-bottom:10px; font-size:0.84rem;">
            <p style="color:#64748B; text-align:center; padding-top:80px;">Selecciona un contacto para ver o iniciar una conversación privada.</p>
          </div>
          <form id="ifdpPrivateChatForm" style="display:flex; gap:8px;">
            <input id="ifdpPrivateMsgInput" placeholder="Escribe un mensaje privado..." style="flex:1; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:999px; font-family:inherit;">
            <button type="submit" style="padding:9px 16px; border-radius:999px; border:none; background:#0F172A; color:#FFF; font-weight:700; cursor:pointer;"><i class="ri-send-plane-fill"></i></button>
          </form>
        </div>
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
          const size = 240; canvas.width = size; canvas.height = size;
          const ctx = canvas.getContext('2d');
          const minSide = Math.min(img.width, img.height);
          ctx.drawImage(img, (img.width - minSide) / 2, (img.height - minSide) / 2, minSide, minSide, 0, 0, size, size);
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
        contactoEmergenciaNombre: document.getElementById('ifdpProfEmergNom').value.trim(),
        contactoEmergenciaTelefono: document.getElementById('ifdpProfEmergTel').value.trim(),
        email: document.getElementById('ifdpProfEmail').value.trim(),
        fotoUrl: currentProfilePhoto
      };
      const res = await fetch('/api/me/profile', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(payload)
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

    document.getElementById('ifdpPrivateChatForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!activeChatPeerId) return alert('Selecciona un destinatario primero.');
      const inp = document.getElementById('ifdpPrivateMsgInput');
      const mensaje = inp.value.trim();
      if (!mensaje) return;
      const res = await fetch(`/api/private/messages/${activeChatPeerId}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ mensaje })
      });
      if (res.ok) {
        inp.value = '';
        await window.ifdpLoadPrivateChat(activeChatPeerId);
      }
    });
  }

  window.ifdpSwitchProfTab = async function (tab) {
    const isChat = tab === 'chat';
    document.getElementById('ifdpProfPane').style.display = isChat ? 'none' : 'block';
    document.getElementById('ifdpChatPane').style.display = isChat ? 'block' : 'none';
    document.getElementById('ifdpTabProf').style.background = isChat ? 'transparent' : '#0F172A';
    document.getElementById('ifdpTabProf').style.color = isChat ? '#475569' : '#FFF';
    document.getElementById('ifdpTabChat').style.background = isChat ? '#0F172A' : 'transparent';
    document.getElementById('ifdpTabChat').style.color = isChat ? '#FFF' : '#475569';
    if (isChat) {
      const r = await fetch('/api/private/contacts', { credentials: 'include' });
      if (r.ok) {
        const { contacts } = await r.json();
        const sel = document.getElementById('ifdpChatPeerSelect');
        sel.innerHTML = '<option value="">-- Elegir persona --</option>' + (contacts || []).map(c => `<option value="${c.id}">${escS(c.nombre)} (${escS(c.role)})</option>`).join('');
        if (activeChatPeerId) {
          sel.value = activeChatPeerId;
          window.ifdpLoadPrivateChat(activeChatPeerId);
        }
      }
    }
  };

  window.ifdpLoadPrivateChat = async function (peerId) {
    activeChatPeerId = peerId || null;
    const box = document.getElementById('ifdpChatMessages');
    if (!peerId) {
      box.innerHTML = '<p style="color:#64748B; text-align:center; padding-top:80px;">Selecciona un contacto.</p>';
      return;
    }
    const r = await fetch(`/api/private/messages/${peerId}`, { credentials: 'include' });
    if (!r.ok) { box.innerHTML = '<p style="color:#DC2626;">No se pudieron cargar los mensajes.</p>'; return; }
    const { messages } = await r.json();
    box.innerHTML = (messages || []).length ? messages.map(m => {
      const isPeer = m.senderId === peerId;
      return `<div style="display:flex; justify-content:${isPeer ? 'flex-start' : 'flex-end'}; margin-bottom:8px;">
        <div style="max-width:80%; padding:8px 12px; border-radius:12px; background:${isPeer ? '#E2E8F0' : '#0F172A'}; color:${isPeer ? '#0F172A' : '#FFF'};">
          <div style="font-size:0.7rem; opacity:0.75; margin-bottom:2px;"><strong>${escS(m.senderNombre)}</strong> · ${new Date(m.createdAt).toLocaleTimeString('es-CL',{hour:'2-digit',minute:'2-digit'})}</div>
          <div>${escS(m.mensaje)}</div>
        </div>
      </div>`;
    }).join('') : '<p style="color:#64748B; text-align:center; padding-top:80px;">Sin mensajes todavía. ¡Escribe el primero!</p>';
    box.scrollTop = box.scrollHeight;
  };

  window.ifdpOpenProfileModal = function (user, cb, openTab = 'prof', peerId = null) {
    ensureProfileModalDOM();
    onProfileSavedCb = cb || null;
    activeChatPeerId = peerId || activeChatPeerId;
    currentProfilePhoto = user.fotoUrl || null;
    document.getElementById('ifdpProfNombre').value = user.nombre || '';
    document.getElementById('ifdpProfRut').value = user.rut || '';
    document.getElementById('ifdpProfTelefono').value = user.telefono || '';
    document.getElementById('ifdpProfEdad').value = user.edad || '';
    document.getElementById('ifdpProfSexo').value = user.sexo === 'F' ? 'F' : 'M';
    document.getElementById('ifdpProfDireccion').value = user.direccion || '';
    document.getElementById('ifdpProfEmergNom').value = user.contactoEmergenciaNombre || '';
    document.getElementById('ifdpProfEmergTel').value = user.contactoEmergenciaTelefono || '';
    document.getElementById('ifdpProfEmail').value = user.email || '';
    const fallbackAvatar = user.sexo === 'F' ? '/images/avatar-lego-mujer.svg' : '/images/avatar-lego-hombre.svg';
    document.getElementById('ifdpProfAvatarPreview').src = user.fotoUrl || fallbackAvatar;
    document.getElementById('ifdpSelfProfileModal').style.display = 'flex';
    window.ifdpSwitchProfTab(openTab);
  };

  window.ifdpCloseProfileModal = function () {
    const el = document.getElementById('ifdpSelfProfileModal');
    if (el) el.style.display = 'none';
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => window.ifdpRegisterSW());
  else window.ifdpRegisterSW();
})();
