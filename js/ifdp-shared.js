// Shared helpers for IFDP Portals: Web Push Opt-In, Self Profile (with Emergency Contact) & Private Chats
(function () {
  // Evita auto-zoom molesto de iOS Safari al enfocar inputs/selects/textareas
  if (!document.getElementById('ifdpNoZoomStyle')) {
    const st = document.createElement('style');
    st.id = 'ifdpNoZoomStyle';
    st.textContent = '@media (max-width: 900px) { input, select, textarea { font-size: 16px !important; } }';
    document.head.appendChild(st);
  }

  window.ifdpLogout = async function () {
    if (!confirm('¿Cerrar tu sesión en este dispositivo?')) return;
    try { await fetch('/api/logout', { method: 'POST', credentials: 'include' }); } catch (_) {}
    window.ifdpCloseProfileModal && window.ifdpCloseProfileModal();
    window.location.href = '/';
  };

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
          <button type="button" id="ifdpTabProf" onclick="window.ifdpSwitchProfTab('prof')" style="flex:1; border:none; padding:8px; border-radius:999px; font-weight:800; font-size:0.8rem; cursor:pointer; background:#0F172A; color:#FFF;">Mis Datos</button>
          <button type="button" id="ifdpTabChat" onclick="window.ifdpSwitchProfTab('chat')" style="flex:1.4; border:none; padding:8px; border-radius:999px; font-weight:800; font-size:0.8rem; cursor:pointer; background:transparent; color:#475569;">Chats y Notificaciones</button>
          <button type="button" onclick="window.ifdpCloseProfileModal(); window.ifdpOpenCounselingModal();" style="flex:1; border:none; padding:8px; border-radius:999px; font-weight:800; font-size:0.8rem; cursor:pointer; background:transparent; color:#7C3AED;">Consejería</button>
        </div>

        <div id="ifdpProfPane">
          <div style="display:flex; align-items:center; gap:14px; margin-bottom:14px;">
            <img id="ifdpProfAvatarPreview" src="/images/logos-2027/avatar-lego-hombre.svg" style="width:66px; height:66px; border-radius:50%; object-fit:cover; border:2px solid #E2E8F0; background:#F8FAFC;">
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
            <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; border-top:1px solid #F1F5F9; padding-top:12px;">
              <button type="button" onclick="window.ifdpLogout()" style="padding:9px 14px; border-radius:999px; border:1.5px solid #FECACA; background:#FEF2F2; color:#B91C1C; font-weight:800; font-size:0.82rem; cursor:pointer;"><i class="ri-logout-box-r-line"></i> Cerrar sesión</button>
              <div style="display:flex; gap:8px;">
                <button type="button" onclick="window.ifdpCloseProfileModal()" style="padding:9px 16px; border-radius:999px; border:1.5px solid #E2E8F0; background:#FFF; font-weight:700; cursor:pointer;">Cerrar</button>
                <button type="submit" style="padding:9px 18px; border-radius:999px; border:none; background:#0F172A; color:#FFF; font-weight:700; cursor:pointer;">Guardar Perfil</button>
              </div>
            </div>
          </form>
        </div>

        <div id="ifdpChatPane" style="display:none;">
          <div id="ifdpLeaderPickerWrap" style="margin-bottom:10px; display:none;">
            <label style="display:block; font-size:0.78rem; font-weight:700; margin-bottom:4px;">Iniciar o abrir conversación con hermano:</label>
            <select id="ifdpChatPeerSelect" onchange="window.ifdpLoadPrivateChat(this.value)" style="width:100%; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:10px; background:#FFF; font-weight:600;"></select>
          </div>
          <div id="ifdpMemberThreadsWrap" style="display:none; margin-bottom:10px;">
            <div style="font-size:0.76rem; font-weight:800; color:#64748B; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:6px;">Tus Conversaciones</div>
            <div id="ifdpMemberThreadsList" style="display:flex; flex-direction:column; gap:6px;"></div>
          </div>
          <div id="ifdpChatHeaderBar" style="display:none; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px; font-size:0.82rem; font-weight:800; color:#0F172A;">
            <span id="ifdpChatPeerTitle">Conversación</span>
            <button type="button" id="ifdpCloseChatBtn" onclick="window.ifdpCloseCurrentThread()" style="display:none; background:#FEE2E2; color:#991B1B; border:1px solid #FCA5A5; border-radius:999px; padding:3px 10px; font-size:0.72rem; font-weight:800; cursor:pointer;">🔒 Cerrar chat</button>
          </div>
          <div id="ifdpChatMessages" style="height:220px; overflow-y:auto; background:#F8FAFC; border:1px solid #E2E8F0; border-radius:12px; padding:12px; margin-bottom:10px; font-size:0.84rem;">
            <p style="color:#64748B; text-align:center; padding-top:60px;">Selecciona un chat para leer y responder.</p>
          </div>
          <div id="ifdpChatClosedBanner" style="display:none; background:#F1F5F9; border:1px solid #CBD5E1; color:#475569; border-radius:10px; padding:9px 12px; font-size:0.8rem; font-weight:700; text-align:center; margin-bottom:12px;">
            🔒 Esta conversación fue cerrada por el líder. El historial queda guardado.
          </div>
          <form id="ifdpPrivateChatForm" style="display:flex; gap:8px; margin-bottom:14px;">
            <input id="ifdpPrivateMsgInput" placeholder="Escribe tu respuesta..." style="flex:1; padding:9px 12px; border:1.5px solid #E2E8F0; border-radius:999px; font-family:inherit;">
            <button type="submit" style="padding:9px 16px; border-radius:999px; border:none; background:#0F172A; color:#FFF; font-weight:700; cursor:pointer;"><i class="ri-send-plane-fill"></i></button>
          </form>
          <div style="border-top:1px solid #E2E8F0; padding-top:12px;">
            <div style="font-size:0.76rem; font-weight:800; color:#64748B; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:8px;"><i class="ri-notification-3-line"></i> Notificaciones Recibidas</div>
            <div id="ifdpInboxNotifications" style="max-height:170px; overflow-y:auto; display:flex; flex-direction:column; gap:6px;">
              <p style="color:#94A3B8; font-size:0.8rem; margin:0;">Cargando notificaciones...</p>
            </div>
          </div>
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
      } else {
        const d = await res.json().catch(() => ({}));
        alert(d.error || 'No se pudo enviar el mensaje.');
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
      const r = await fetch('/api/private/inbox', { credentials: 'include' });
      if (r.ok) {
        const { canStartChat, contacts, notifications } = await r.json();
        window._ifdpContactsCache = contacts || [];
        const leaderWrap = document.getElementById('ifdpLeaderPickerWrap');
        const memWrap = document.getElementById('ifdpMemberThreadsWrap');
        const memList = document.getElementById('ifdpMemberThreadsList');
        const sel = document.getElementById('ifdpChatPeerSelect');
        const form = document.getElementById('ifdpPrivateChatForm');
        const box = document.getElementById('ifdpChatMessages');

        if (canStartChat) {
          leaderWrap.style.display = 'block';
          memWrap.style.display = 'none';
          sel.innerHTML = '<option value="">-- Elegir persona para chatear --</option>'
            + (contacts || []).map(c => `<option value="${escS(c.id)}">${c.closed ? '🔒 ' : (c.hasThread ? '💬 ' : '')}${escS(c.nombre)} (${escS(c.role)})</option>`).join('');
          if (activeChatPeerId && (contacts || []).some(c => c.id === activeChatPeerId)) {
            sel.value = activeChatPeerId;
            window.ifdpLoadPrivateChat(activeChatPeerId);
          } else {
            document.getElementById('ifdpChatHeaderBar').style.display = 'none';
            document.getElementById('ifdpChatClosedBanner').style.display = 'none';
            form.style.display = 'none';
            box.innerHTML = '<p style="color:#64748B; text-align:center; padding-top:60px;">Selecciona un hermano arriba para iniciar o continuar un chat.</p>';
          }
        } else {
          // Miembro regular: NO mostrar selector para elegir con quién chatear
          leaderWrap.style.display = 'none';
          if ((contacts || []).length) {
            memWrap.style.display = 'block';
            memList.innerHTML = contacts.map(c => `
              <button type="button" onclick="window.ifdpLoadPrivateChat('${escS(c.id)}')" style="display:flex; justify-content:space-between; align-items:center; width:100%; text-align:left; padding:9px 12px; border-radius:10px; border:1.5px solid ${activeChatPeerId===c.id?'#0F172A':'#E2E8F0'}; background:${activeChatPeerId===c.id?'#EFF6FF':'#FFF'}; cursor:pointer; font-family:inherit; font-size:0.84rem; font-weight:700; color:#0F172A;">
                <span>${c.closed ? '🔒 ' : '💬 '}Chat con ${escS(c.nombre)}</span>
                <span style="font-size:0.7rem; color:${c.closed?'#991B1B':'#0284C7'};">${c.closed ? 'Cerrado' : 'Abrir'}</span>
              </button>
            `).join('');
            const firstId = (activeChatPeerId && contacts.some(c => c.id === activeChatPeerId)) ? activeChatPeerId : contacts[0].id;
            window.ifdpLoadPrivateChat(firstId);
          } else {
            memWrap.style.display = 'none';
            document.getElementById('ifdpChatHeaderBar').style.display = 'none';
            document.getElementById('ifdpChatClosedBanner').style.display = 'none';
            form.style.display = 'none';
            box.innerHTML = '<p style="color:#64748B; text-align:center; padding-top:60px;">No tienes chats activos por el momento. Cuando un líder o pastor te escriba, aparecerá aquí.</p>';
          }
        }
        const nBox = document.getElementById('ifdpInboxNotifications');
        if (nBox) {
          nBox.innerHTML = (notifications || []).length ? notifications.map(n => `
            <div style="background:${n.tipo === 'chat' ? '#EFF6FF' : '#FFF7ED'}; border:1px solid ${n.tipo === 'chat' ? '#BFDBFE' : '#FED7AA'}; border-radius:10px; padding:8px 10px; font-size:0.8rem;">
              <div style="display:flex; justify-content:space-between; gap:8px;">
                <strong style="color:#0F172A;">${escS(n.titulo)}</strong>
                <span style="font-size:0.68rem; color:#64748B; white-space:nowrap;">${new Date(n.createdAt).toLocaleDateString('es-CL')}</span>
              </div>
              <div style="color:#334155; margin-top:2px;">${escS(n.mensaje)}</div>
            </div>
          `).join('') : '<p style="color:#94A3B8; font-size:0.8rem; margin:0;">Aún no has recibido notificaciones.</p>';
        }
      }
    }
  };

  window.ifdpCloseCurrentThread = async function () {
    if (!activeChatPeerId) return;
    if (!confirm('¿Cerrar este chat definitivamente? El historial quedará guardado, pero nadie podrá volver a escribir en esta conversación.')) return;
    const r = await fetch(`/api/private/threads/${activeChatPeerId}/close`, { method: 'POST', credentials: 'include' });
    if (r.ok) {
      await window.ifdpSwitchProfTab('chat');
      await window.ifdpLoadPrivateChat(activeChatPeerId);
    } else {
      const d = await r.json().catch(() => ({}));
      alert(d.error || 'No se pudo cerrar el chat.');
    }
  };

  window.ifdpLoadPrivateChat = async function (peerId) {
    activeChatPeerId = peerId || null;
    const box = document.getElementById('ifdpChatMessages');
    const hdr = document.getElementById('ifdpChatHeaderBar');
    const peerTitle = document.getElementById('ifdpChatPeerTitle');
    const closeBtn = document.getElementById('ifdpCloseChatBtn');
    const closedBanner = document.getElementById('ifdpChatClosedBanner');
    const form = document.getElementById('ifdpPrivateChatForm');
    if (!peerId) {
      if (hdr) hdr.style.display = 'none';
      if (closedBanner) closedBanner.style.display = 'none';
      if (form) form.style.display = 'none';
      box.innerHTML = '<p style="color:#64748B; text-align:center; padding-top:60px;">Selecciona una conversación.</p>';
      return;
    }
    const r = await fetch(`/api/private/messages/${peerId}`, { credentials: 'include' });
    if (!r.ok) { box.innerHTML = '<p style="color:#DC2626;">No se pudieron cargar los mensajes.</p>'; return; }
    const { messages, closed, canClose } = await r.json();
    const peerObj = (window._ifdpContactsCache || []).find(c => c.id === peerId);
    if (hdr) hdr.style.display = 'flex';
    if (peerTitle) peerTitle.textContent = `Chat con ${peerObj ? peerObj.nombre : 'Hermano'}${closed ? ' (Cerrado)' : ''}`;
    if (closeBtn) closeBtn.style.display = (canClose && !closed) ? 'inline-flex' : 'none';
    if (closedBanner) closedBanner.style.display = closed ? 'block' : 'none';
    if (form) form.style.display = closed ? 'none' : 'flex';
    box.innerHTML = (messages || []).length ? messages.map(m => {
      const isPeer = m.senderId === peerId;
      return `<div style="display:flex; justify-content:${isPeer ? 'flex-start' : 'flex-end'}; margin-bottom:8px;">
        <div style="max-width:80%; padding:8px 12px; border-radius:12px; background:${isPeer ? '#E2E8F0' : '#0F172A'}; color:${isPeer ? '#0F172A' : '#FFF'};">
          <div style="font-size:0.7rem; opacity:0.75; margin-bottom:2px;"><strong>${escS(m.senderNombre)}</strong> · ${new Date(m.createdAt).toLocaleTimeString('es-CL',{hour:'2-digit',minute:'2-digit'})}</div>
          <div>${escS(m.mensaje)}</div>
        </div>
      </div>`;
    }).join('') : '<p style="color:#64748B; text-align:center; padding-top:60px;">Sin mensajes todavía.</p>';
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
    const fallbackAvatar = user.sexo === 'F' ? '/images/logos-2027/avatar-lego-mujer.svg' : '/images/logos-2027/avatar-lego-hombre.svg';
    document.getElementById('ifdpProfAvatarPreview').src = user.fotoUrl || fallbackAvatar;
    document.getElementById('ifdpSelfProfileModal').style.display = 'flex';
    window.ifdpSwitchProfTab(openTab);
  };

  window.ifdpCloseProfileModal = function () {
    const el = document.getElementById('ifdpSelfProfileModal');
    if (el) el.style.display = 'none';
  };

  // ========================================================================
  // CONSEJERÍA PASTORAL (Modal limpio similar a la referencia del usuario)
  // ========================================================================
  function ensureCounselingModalDOM() {
    if (document.getElementById('ifdpCounselingModal')) return;
    const div = document.createElement('div');
    div.id = 'ifdpCounselingModal';
    div.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(15,23,42,0.58); backdrop-filter:blur(5px); z-index:2600; justify-content:center; align-items:center; padding:16px;';
    div.innerHTML = `
      <div style="background:#F8FAFC; color:#0F172A; border-radius:22px; width:100%; max-width:500px; max-height:92vh; overflow-y:auto; padding:24px; box-shadow:0 24px 60px rgba(0,0,0,0.3); font-family:'Plus Jakarta Sans',system-ui,sans-serif;">
        <div style="display:flex; justify-content:space-between; align-items:flex-start; margin-bottom:10px;">
          <div>
            <h2 style="font-size:1.35rem; font-weight:800; margin:0; color:#0F172A;">Consejería pastoral</h2>
            <div id="ifdpCounselUserMeta" style="font-size:0.84rem; color:#64748B; margin-top:2px;">Iglesia Familias de Paz · Confidencial</div>
          </div>
          <button type="button" onclick="window.ifdpCloseCounselingModal()" style="background:none; border:none; font-size:1.6rem; line-height:1; cursor:pointer; color:#64748B;">&times;</button>
        </div>

        <div style="background:#FFFFFF; border:1px solid #E2E8F0; border-radius:18px; padding:20px; box-shadow:0 4px 16px rgba(15,23,42,0.05);">
          <h3 style="margin:0 0 6px 0; font-size:1.05rem; font-weight:800; color:#0F172A;">Pedir consejería</h3>
          <p style="font-size:0.88rem; color:#475569; margin:0 0 14px 0; line-height:1.45;">
            Elige con quién deseas conversar. <strong>Lo que conversen queda estrictamente entre ustedes.</strong>
          </p>
          <form id="ifdpCounselForm">
            <div id="ifdpCounselVisitorFields" style="display:none; margin-bottom:12px;">
              <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:10px;">
                <div>
                  <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px; color:#334155;">Tu nombre</label>
                  <input id="ifdpCounselNombre" type="text" placeholder="Nombre y apellido" style="width:100%; padding:10px 12px; border:1.5px solid #CBD5E1; border-radius:12px; font-family:inherit; box-sizing:border-box;">
                </div>
                <div>
                  <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px; color:#334155;">Teléfono / WhatsApp</label>
                  <input id="ifdpCounselTelefono" type="text" placeholder="+56 9..." style="width:100%; padding:10px 12px; border:1.5px solid #CBD5E1; border-radius:12px; font-family:inherit; box-sizing:border-box;">
                </div>
              </div>
              <div>
                <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px; color:#334155;">RUT (opcional)</label>
                <input id="ifdpCounselRut" type="text" placeholder="12.345.678-9" style="width:100%; padding:10px 12px; border:1.5px solid #CBD5E1; border-radius:12px; font-family:inherit; box-sizing:border-box;">
              </div>
            </div>

            <div style="margin-bottom:12px;">
              <label style="display:block; font-size:0.84rem; font-weight:700; margin-bottom:5px; color:#334155;">¿Con quién quieres conversar?</label>
              <select id="ifdpCounselPastor" style="width:100%; padding:11px 12px; border:1.5px solid #CBD5E1; border-radius:12px; font-family:inherit; font-weight:600; background:#FFF; box-sizing:border-box;">
                <option value="Pastor Christopher">Pastor Christopher</option>
                <option value="Pastora Jocelyn">Pastora Jocelyn</option>
                <option value="Ambos pastores">Ambos pastores</option>
                <option value="Indistinto">Indistinto (quien tenga disponibilidad)</option>
              </select>
            </div>

            <div style="margin-bottom:12px;">
              <label style="display:block; font-size:0.84rem; font-weight:700; margin-bottom:5px; color:#334155;">¿Sobre qué quieres conversar?</label>
              <input id="ifdpCounselTema" type="text" required placeholder="Por ejemplo: familia, ministerio, una decisión" style="width:100%; padding:11px 12px; border:1.5px solid #CBD5E1; border-radius:12px; font-family:inherit; box-sizing:border-box;">
            </div>

            <div style="margin-bottom:12px;">
              <label style="display:block; font-size:0.84rem; font-weight:700; margin-bottom:5px; color:#334155;">Cuéntale un poco más (opcional)</label>
              <textarea id="ifdpCounselDetalle" rows="3" style="width:100%; padding:11px 12px; border:1.5px solid #CBD5E1; border-radius:12px; font-family:inherit; resize:vertical; box-sizing:border-box;"></textarea>
            </div>

            <div style="margin-bottom:12px;">
              <label style="display:block; font-size:0.84rem; font-weight:700; margin-bottom:5px; color:#334155;">¿Cómo prefieres?</label>
              <select id="ifdpCounselModalidad" style="width:100%; padding:11px 12px; border:1.5px solid #CBD5E1; border-radius:12px; font-family:inherit; background:#FFF; box-sizing:border-box;">
                <option value="Presencial">Presencial</option>
                <option value="Online (Zoom / Llamada)">Online (Zoom / Llamada)</option>
                <option value="WhatsApp">WhatsApp</option>
                <option value="En reunión (antes o después)">En reunión (antes o después)</option>
              </select>
            </div>

            <label style="display:flex; align-items:center; gap:9px; font-size:0.88rem; font-weight:600; color:#334155; cursor:pointer; margin-bottom:16px;">
              <input id="ifdpCounselUrgente" type="checkbox" style="width:18px; height:18px; accent-color:#DC2626;">
              Es urgente
            </label>

            <div id="ifdpCounselFeedback" style="display:none; padding:10px 12px; border-radius:10px; font-size:0.84rem; font-weight:700; margin-bottom:12px;"></div>

            <div style="display:flex; justify-content:flex-end;">
              <button type="submit" id="ifdpCounselSubmitBtn" style="background:#475569; color:#FFF; border:none; padding:11px 22px; border-radius:12px; font-weight:800; font-size:0.9rem; cursor:pointer;">Enviar solicitud</button>
            </div>
          </form>
        </div>

        <div id="ifdpCounselMyListWrap" style="display:none; margin-top:14px;">
          <div style="font-size:0.78rem; font-weight:800; color:#64748B; text-transform:uppercase; letter-spacing:0.05em; margin-bottom:6px;">Mis solicitudes recientes</div>
          <div id="ifdpCounselMyList" style="display:flex; flex-direction:column; gap:6px;"></div>
        </div>
      </div>
    `;
    document.body.appendChild(div);
    div.addEventListener('click', (e) => { if (e.target === div) window.ifdpCloseCounselingModal(); });

    document.getElementById('ifdpCounselForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = document.getElementById('ifdpCounselSubmitBtn');
      const fb = document.getElementById('ifdpCounselFeedback');
      btn.disabled = true; btn.textContent = 'Enviando...';
      fb.style.display = 'none';
      const payload = {
        nombre: document.getElementById('ifdpCounselNombre').value.trim(),
        telefono: document.getElementById('ifdpCounselTelefono').value.trim(),
        rut: document.getElementById('ifdpCounselRut').value.trim(),
        pastorDestino: document.getElementById('ifdpCounselPastor').value,
        tema: document.getElementById('ifdpCounselTema').value.trim(),
        detalle: document.getElementById('ifdpCounselDetalle').value.trim(),
        modalidad: document.getElementById('ifdpCounselModalidad').value,
        urgente: document.getElementById('ifdpCounselUrgente').checked
      };
      try {
        const r = await fetch('/api/counseling', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
          body: JSON.stringify(payload)
        });
        const d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Error al enviar');
        fb.style.display = 'block';
        fb.style.background = '#DCFCE7'; fb.style.color = '#166534';
        fb.textContent = '✅ Solicitud enviada de forma confidencial. Te contactaremos pronto.';
        document.getElementById('ifdpCounselTema').value = '';
        document.getElementById('ifdpCounselDetalle').value = '';
        document.getElementById('ifdpCounselUrgente').checked = false;
        loadMyCounseling();
      } catch (err) {
        fb.style.display = 'block';
        fb.style.background = '#FEE2E2'; fb.style.color = '#991B1B';
        fb.textContent = err.message;
      } finally {
        btn.disabled = false; btn.textContent = 'Enviar solicitud';
      }
    });
  }

  async function loadMyCounseling() {
    const wrap = document.getElementById('ifdpCounselMyListWrap');
    const listEl = document.getElementById('ifdpCounselMyList');
    try {
      const r = await fetch('/api/counseling/mine', { credentials: 'include' });
      if (!r.ok) { wrap.style.display = 'none'; return; }
      const { requests } = await r.json();
      if (!requests || !requests.length) { wrap.style.display = 'none'; return; }
      wrap.style.display = 'block';
      const stLabels = { pendiente: 'Pendiente', agendada: 'Agendada', en_seguimiento: 'En seguimiento', completada: 'Completada', cancelada: 'Cancelada' };
      listEl.innerHTML = requests.slice(0, 4).map(q => `
        <div style="background:#FFF; border:1px solid #E2E8F0; border-radius:12px; padding:10px 12px; font-size:0.82rem;">
          <div style="display:flex; justify-content:space-between; gap:8px;">
            <strong>${escS(q.tema)}</strong>
            <span style="font-size:0.72rem; font-weight:800; padding:2px 8px; border-radius:999px; background:${q.estado === 'agendada' ? '#DCFCE7' : q.estado === 'completada' ? '#E2E8F0' : '#FEF3C7'}; color:#0F172A;">${stLabels[q.estado] || q.estado}</span>
          </div>
          <div style="color:#64748B; font-size:0.76rem; margin-top:3px;">${escS(q.pastorDestino)} · ${escS(q.modalidad)}${q.fechaAgendada ? ' · 📅 ' + escS(q.fechaAgendada) : ''}</div>
        </div>
      `).join('');
    } catch (_) {
      wrap.style.display = 'none';
    }
  }

  window.ifdpOpenCounselingModal = async function () {
    ensureCounselingModalDOM();
    document.getElementById('ifdpCounselFeedback').style.display = 'none';
    const meta = document.getElementById('ifdpCounselUserMeta');
    const vf = document.getElementById('ifdpCounselVisitorFields');
    const nomInp = document.getElementById('ifdpCounselNombre');
    try {
      const r = await fetch('/api/me', { credentials: 'include' });
      if (r.ok) {
        const d = await r.json();
        const u = d.user || {};
        meta.textContent = `${u.nombre || 'Miembro'}${u.rut ? ' · ' + u.rut : ''}`;
        vf.style.display = 'none';
        nomInp.required = false;
        loadMyCounseling();
      } else {
        meta.textContent = 'Iglesia Familias de Paz · Confidencial';
        vf.style.display = 'block';
        nomInp.required = true;
        document.getElementById('ifdpCounselMyListWrap').style.display = 'none';
      }
    } catch (_) {
      vf.style.display = 'block';
      nomInp.required = true;
    }
    document.getElementById('ifdpCounselingModal').style.display = 'flex';
  };

  window.ifdpCloseCounselingModal = function () {
    const el = document.getElementById('ifdpCounselingModal');
    if (el) el.style.display = 'none';
  };

  // ========================================================================
  // NOTA DE LÍDER (Reutilizable en cada dashboard — va al informe semanal/mensual)
  // ========================================================================
  window.ifdpMountLeaderNoteBox = function (containerId, ministrySlug, ministryLabel) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const safeSlug = String(ministrySlug || 'general').replace(/[^a-z0-9_-]/gi, '');
    el.innerHTML = `
      <div style="background:#FFFBEB; border:1.5px solid #FDE68A; border-radius:16px; padding:16px; margin:16px 0; font-family:'Plus Jakarta Sans',system-ui,sans-serif;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px;">
          <div style="font-weight:800; font-size:0.92rem; color:#92400E;">
            <i class="ri-sticky-note-fill"></i> Nota del Líder · ${escS(ministryLabel || ministrySlug)}
          </div>
          <span style="font-size:0.72rem; font-weight:700; color:#B45309; background:#FEF3C7; padding:2px 9px; border-radius:999px;">Se incluye en informe semanal/mensual</span>
        </div>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <textarea id="lnInput_${safeSlug}" rows="2" placeholder="Deja una observación, avance o aviso importante para el informe pastoral..." style="flex:1; min-width:220px; padding:9px 12px; border:1.5px solid #FCD34D; border-radius:10px; font-family:inherit; background:#FFF; font-size:0.86rem;"></textarea>
          <button type="button" id="lnBtn_${safeSlug}" style="background:#D97706; color:#FFF; border:none; padding:0 18px; min-height:42px; border-radius:10px; font-weight:800; font-size:0.84rem; cursor:pointer;">Guardar nota</button>
        </div>
        <div id="lnList_${safeSlug}" style="margin-top:10px; display:flex; flex-direction:column; gap:6px;"></div>
      </div>
    `;
    const loadNotes = async () => {
      const box = document.getElementById('lnList_' + safeSlug);
      if (!box) return;
      try {
        const r = await fetch('/api/leader-notes?ministry=' + encodeURIComponent(safeSlug) + '&limit=5', { credentials: 'include' });
        if (!r.ok) { el.style.display = 'none'; return; }
        el.style.display = 'block';
        const { notes } = await r.json();
        box.innerHTML = (notes || []).map(n => `
          <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:8px; background:#FFF; border:1px solid #FDE68A; border-radius:10px; padding:8px 10px; font-size:0.82rem;">
            <div>
              <strong style="color:#78350F;">${escS(n.authorNombre)}</strong> <span style="color:#94A3B8; font-size:0.74rem;">· ${escS(n.fecha)}</span>
              <div style="color:#1E293B; margin-top:2px;">${escS(n.nota)}</div>
            </div>
            <button type="button" data-del="${n.id}" style="background:none; border:none; color:#DC2626; cursor:pointer; font-size:1rem; padding:0 4px;" title="Eliminar">&times;</button>
          </div>
        `).join('');
        box.querySelectorAll('button[data-del]').forEach(b => {
          b.onclick = async () => {
            if (!confirm('¿Eliminar esta nota?')) return;
            await fetch('/api/leader-notes/' + b.dataset.del, { method: 'DELETE', credentials: 'include' });
            loadNotes();
          };
        });
      } catch (_) {}
    };
    document.getElementById('lnBtn_' + safeSlug).onclick = async () => {
      const inp = document.getElementById('lnInput_' + safeSlug);
      const val = inp.value.trim();
      if (!val) return;
      const r = await fetch('/api/leader-notes', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ ministrySlug: safeSlug, nota: val, incluirEnReporte: true })
      });
      if (r.ok) { inp.value = ''; loadNotes(); }
      else { const d = await r.json().catch(() => ({})); alert(d.error || 'No se pudo guardar'); }
    };
    loadNotes();
  };

  // ========================================================================
  // AUTO-PROMPT DE NOTIFICACIONES PUSH AL ENTRAR / DESCARGAR LA APP
  // ========================================================================
  function isIosSafariNotStandalone() {
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isStandalone = window.navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches);
    return isIOS && !isStandalone;
  }

  function showPushPromptBanner(mode) {
    if (document.getElementById('ifdpPushPromptBanner')) return;
    const bar = document.createElement('div');
    bar.id = 'ifdpPushPromptBanner';
    bar.style.cssText = 'position:fixed; left:16px; right:16px; bottom:18px; max-width:440px; margin:0 auto; z-index:2400; background:#0F172A; color:#FFF; border:1px solid rgba(255,255,255,0.14); border-radius:18px; padding:16px 18px; box-shadow:0 20px 50px rgba(0,0,0,0.38); font-family:\'Plus Jakarta Sans\',system-ui,sans-serif;';
    if (mode === 'ios_install') {
      bar.innerHTML = `
        <div style="display:flex; gap:12px; align-items:flex-start;">
          <img src="/images/logos-2027/apple-touch-icon.png" style="width:44px; height:44px; border-radius:11px; flex-shrink:0;">
          <div style="flex:1;">
            <div style="font-weight:800; font-size:0.95rem; margin-bottom:4px;">Activa tus notificaciones en iPhone</div>
            <div style="font-size:0.81rem; color:#CBD5E1; line-height:1.4;">En iPhone primero toca <strong>Compartir (↑) → Agregar a pantalla de inicio</strong>, y al abrir la app te pediremos permiso para enviarte avisos de reuniones y turnos.</div>
            <div style="display:flex; justify-content:flex-end; margin-top:10px;">
              <button type="button" id="ifdpPushDismissBtn" style="background:rgba(255,255,255,0.12); color:#FFF; border:none; padding:7px 14px; border-radius:999px; font-weight:700; font-size:0.8rem; cursor:pointer;">Entendido</button>
            </div>
          </div>
        </div>
      `;
    } else {
      bar.innerHTML = `
        <div style="display:flex; gap:12px; align-items:flex-start;">
          <img src="/images/logos-2027/apple-touch-icon.png" style="width:44px; height:44px; border-radius:11px; flex-shrink:0;">
          <div style="flex:1;">
            <div style="font-weight:800; font-size:0.96rem; margin-bottom:4px;">¿Permitir notificaciones de IFDP?</div>
            <div style="font-size:0.81rem; color:#CBD5E1; line-height:1.4;">Te avisaremos de las reuniones (miércoles 8 PM y domingo 10 AM), turnos y listas semanales.</div>
            <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:12px; flex-wrap:wrap;">
              <button type="button" id="ifdpPushDismissBtn" style="background:transparent; color:#CBD5E1; border:1px solid rgba(255,255,255,0.22); padding:8px 14px; border-radius:999px; font-weight:700; font-size:0.8rem; cursor:pointer;">Ahora no</button>
              <button type="button" id="ifdpPushAllowBtn" style="background:linear-gradient(135deg,#F59E0B,#EA580C); color:#FFF; border:none; padding:8px 16px; border-radius:999px; font-weight:800; font-size:0.82rem; cursor:pointer;">Sí, activar avisos</button>
            </div>
          </div>
        </div>
      `;
    }
    document.body.appendChild(bar);
    document.getElementById('ifdpPushDismissBtn').onclick = () => {
      try { localStorage.setItem('ifdp_push_prompt_dismissed_at', String(Date.now())); } catch (_) {}
      bar.remove();
      setTimeout(() => { if (window.ifdpMaybeShowLoginDisclaimer) window.ifdpMaybeShowLoginDisclaimer(); }, 350);
    };
    const allowBtn = document.getElementById('ifdpPushAllowBtn');
    if (allowBtn) {
      allowBtn.onclick = async () => {
        allowBtn.disabled = true;
        allowBtn.textContent = 'Activando...';
        await window.ifdpEnablePush(document.getElementById('pushBtn'));
        bar.remove();
        setTimeout(() => { if (window.ifdpMaybeShowLoginDisclaimer) window.ifdpMaybeShowLoginDisclaimer(); }, 350);
      };
    }
  }

  window.ifdpSyncPushSubscription = async function () {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const reg = await window.ifdpRegisterSW();
      if (!reg) return;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const keyRes = await fetch('/api/push/public-key');
        const { publicKey } = await keyRes.json();
        if (!publicKey) return;
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey)
        });
      }
      await fetch('/api/push/subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ subscription: sub })
      });
    } catch (_) {}
  };

  window.ifdpMaybePromptPush = async function () {
    try {
      const lastDismiss = Number(localStorage.getItem('ifdp_push_prompt_dismissed_at') || '0');
      const threeDays = 3 * 24 * 60 * 60 * 1000;
      const recentlyDismissed = lastDismiss && (Date.now() - lastDismiss) < threeDays;

      // Caso iPhone / iPad Safari sin instalar como app
      if (isIosSafariNotStandalone()) {
        if (!recentlyDismissed) showPushPromptBanner('ios_install');
        return;
      }

      if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;

      // Si ya concedió permiso, sincronizar silenciosamente la suscripción con el usuario actual (si inició sesión)
      if (Notification.permission === 'granted') {
        await window.ifdpSyncPushSubscription();
        setTimeout(() => { if (window.ifdpMaybeShowLoginDisclaimer) window.ifdpMaybeShowLoginDisclaimer(); }, 400);
        return;
      }
      if (Notification.permission === 'denied') {
        setTimeout(() => { if (window.ifdpMaybeShowLoginDisclaimer) window.ifdpMaybeShowLoginDisclaimer(); }, 400);
        return;
      }
      if (recentlyDismissed) {
        setTimeout(() => { if (window.ifdpMaybeShowLoginDisclaimer) window.ifdpMaybeShowLoginDisclaimer(); }, 400);
        return;
      }
      showPushPromptBanner('prompt');
    } catch (_) {}
  };

  // ========================================================================
  // MODAL DE INICIO DE SESIÓN GLOBAL + DISCLAIMER PARA INVITAR A INICIAR SESIÓN
  // ========================================================================
  window.ifdpOpenLoginModal = function (onSuccess) {
    let m = document.getElementById('ifdpQuickLoginModal');
    if (!m) {
      m = document.createElement('div');
      m.id = 'ifdpQuickLoginModal';
      m.style.cssText = 'display:none; position:fixed; inset:0; background:rgba(15,23,42,0.62); backdrop-filter:blur(5px); z-index:2650; justify-content:center; align-items:center; padding:16px;';
      m.innerHTML = `
        <div style="background:#FFF; color:#0F172A; border-radius:22px; width:100%; max-width:410px; padding:26px; box-shadow:0 24px 60px rgba(0,0,0,0.32); font-family:'Plus Jakarta Sans',system-ui,sans-serif;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
            <div style="display:flex; align-items:center; gap:10px;">
              <img src="/images/logos-2027/apple-touch-icon.png" style="width:36px; height:36px; border-radius:9px;">
              <h3 style="margin:0; font-size:1.15rem; font-weight:800;">Iniciar Sesión</h3>
            </div>
            <button type="button" onclick="document.getElementById('ifdpQuickLoginModal').style.display='none'" style="background:none; border:none; font-size:1.6rem; color:#64748B; cursor:pointer;">&times;</button>
          </div>
          <p style="font-size:0.84rem; color:#64748B; margin:0 0 14px 0;">Accede a tu perfil, turnos, consejería, resaltados de Biblia y notificaciones personalizadas.</p>
          <form id="ifdpQuickLoginForm">
            <div style="margin-bottom:10px;">
              <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px;">Usuario o Nombre</label>
              <input id="ifdpQLUser" type="text" required placeholder="Ej: Juan Pérez" style="width:100%; padding:10px 12px; border:1.5px solid #CBD5E1; border-radius:11px; font-family:inherit; box-sizing:border-box;">
            </div>
            <div style="margin-bottom:12px;">
              <label style="display:block; font-size:0.8rem; font-weight:700; margin-bottom:4px;">Contraseña</label>
              <input id="ifdpQLPass" type="password" required placeholder="••••••••" style="width:100%; padding:10px 12px; border:1.5px solid #CBD5E1; border-radius:11px; font-family:inherit; box-sizing:border-box;">
            </div>
            <div id="ifdpQLErr" style="display:none; color:#DC2626; font-size:0.82rem; font-weight:700; margin-bottom:10px;"></div>
            <button type="submit" id="ifdpQLSubmit" style="width:100%; background:#0F172A; color:#FFF; border:none; padding:11px; border-radius:12px; font-weight:800; font-size:0.9rem; cursor:pointer;">Entrar</button>
          </form>
        </div>
      `;
      document.body.appendChild(m);
      m.addEventListener('click', (e) => { if (e.target === m) m.style.display = 'none'; });
    }
    const form = document.getElementById('ifdpQuickLoginForm');
    form.onsubmit = async (e) => {
      e.preventDefault();
      const btn = document.getElementById('ifdpQLSubmit');
      const err = document.getElementById('ifdpQLErr');
      err.style.display = 'none';
      btn.disabled = true; btn.textContent = 'Ingresando...';
      try {
        const r = await fetch('/api/login', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'include',
          body: JSON.stringify({
            username: document.getElementById('ifdpQLUser').value.trim().replace(/\s+/g, ' '),
            password: document.getElementById('ifdpQLPass').value
          })
        });
        const d = await r.json();
        if (!r.ok || !d.success) throw new Error(d.error || 'Usuario o contraseña incorrectos');
        m.style.display = 'none';
        const ld = document.getElementById('ifdpLoginDisclaimer');
        if (ld) ld.remove();
        await window.ifdpSyncPushSubscription();
        if (typeof onSuccess === 'function') onSuccess(d.user);
        else window.ifdpOpenProfileModal(d.user);
      } catch (ex) {
        err.style.display = 'block';
        err.textContent = ex.message;
      } finally {
        btn.disabled = false; btn.textContent = 'Entrar';
      }
    };
    m.style.display = 'flex';
  };

  window.ifdpOpenSmartProfile = async function () {
    try {
      const r = await fetch('/api/me', { credentials: 'include' });
      if (r.ok) {
        const d = await r.json();
        if (d.authenticated && d.user) {
          window.ifdpOpenProfileModal(d.user);
          return;
        }
      }
    } catch (_) {}
    window.ifdpOpenLoginModal();
  };

  window.ifdpMaybeShowLoginDisclaimer = async function () {
    // Solo mostrar en la página principal (y no si ya hay otro banner abierto)
    if (window.location.pathname !== '/' && window.location.pathname !== '/index.html') return;
    if (document.getElementById('ifdpPushPromptBanner')) return;
    if (document.getElementById('ifdpLoginDisclaimer')) return;
    try {
      const lastD = Number(localStorage.getItem('ifdp_login_disc_dismissed_at') || '0');
      if (lastD && (Date.now() - lastD) < 2 * 24 * 60 * 60 * 1000) return;
      const r = await fetch('/api/me', { credentials: 'include' });
      if (r.ok) {
        const d = await r.json();
        if (d.authenticated) return;
      }
      const bar = document.createElement('div');
      bar.id = 'ifdpLoginDisclaimer';
      bar.style.cssText = 'position:fixed; left:16px; right:16px; bottom:18px; max-width:440px; margin:0 auto; z-index:2350; background:#FFFFFF; color:#0F172A; border:1.5px solid #E2E8F0; border-radius:18px; padding:14px 16px; box-shadow:0 16px 40px rgba(15,23,42,0.18); font-family:\'Plus Jakarta Sans\',system-ui,sans-serif;';
      bar.innerHTML = `
        <div style="display:flex; gap:12px; align-items:center;">
          <img src="/images/logos-2027/avatar-lego-hombre.svg" style="width:42px; height:42px; border-radius:50%; background:#F1F5F9; border:1px solid #E2E8F0; flex-shrink:0;">
          <div style="flex:1;">
            <div style="font-weight:800; font-size:0.9rem; margin-bottom:2px;">Inicia sesión para una mejor experiencia</div>
            <div style="font-size:0.78rem; color:#64748B; line-height:1.35;">Recibe avisos personalizados, guarda tu Biblia, revisa turnos y accede a Consejería.</div>
          </div>
        </div>
        <div style="display:flex; gap:8px; justify-content:flex-end; margin-top:10px;">
          <button type="button" id="ifdpLDDismiss" style="background:transparent; color:#64748B; border:1px solid #CBD5E1; padding:6px 12px; border-radius:999px; font-weight:700; font-size:0.78rem; cursor:pointer;">Luego</button>
          <button type="button" id="ifdpLDLogin" style="background:#0F172A; color:#FFF; border:none; padding:6px 15px; border-radius:999px; font-weight:800; font-size:0.78rem; cursor:pointer;">Iniciar sesión</button>
        </div>
      `;
      document.body.appendChild(bar);
      document.getElementById('ifdpLDDismiss').onclick = () => {
        try { localStorage.setItem('ifdp_login_disc_dismissed_at', String(Date.now())); } catch (_) {}
        bar.remove();
      };
      document.getElementById('ifdpLDLogin').onclick = () => {
        bar.remove();
        window.ifdpOpenLoginModal();
      };
    } catch (_) {}
  };

  // ========================================================================
  // SELECTOR DE COLOR SEMANAL CONECTADO (HEX <-> NOMBRE EN ESPAÑOL)
  // ========================================================================
  window.IFDP_COLOR_PALETTE = [
    { name: 'Blanco', hex: '#F8FAFC' },
    { name: 'Negro', hex: '#0F172A' },
    { name: 'Rosado', hex: '#EC4899' },
    { name: 'Ciruela / Vino', hex: '#881337' },
    { name: 'Rojo', hex: '#DC2626' },
    { name: 'Naranjo', hex: '#EA580C' },
    { name: 'Dorado', hex: '#D97706' },
    { name: 'Amarillo', hex: '#EAB308' },
    { name: 'Verde', hex: '#16A34A' },
    { name: 'Turquesa', hex: '#0D9488' },
    { name: 'Celeste', hex: '#0EA5E9' },
    { name: 'Azul Rey', hex: '#1D4ED8' },
    { name: 'Azul Marino', hex: '#1E3A8A' },
    { name: 'Morado', hex: '#7C3AED' },
    { name: 'Lila', hex: '#A855F7' },
    { name: 'Beige', hex: '#D6B98C' },
    { name: 'Gris', hex: '#64748B' }
  ];

  function hexToRgb(hex) {
    const h = String(hex || '').replace('#', '');
    if (h.length !== 6) return null;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }

  window.ifdpColorNameFromHex = function (hex) {
    const rgb = hexToRgb(hex);
    if (!rgb) return '';
    let best = window.IFDP_COLOR_PALETTE[0];
    let bestDist = Infinity;
    for (const c of window.IFDP_COLOR_PALETTE) {
      const cr = hexToRgb(c.hex);
      const d = (rgb[0] - cr[0]) ** 2 + (rgb[1] - cr[1]) ** 2 + (rgb[2] - cr[2]) ** 2;
      if (d < bestDist) { bestDist = d; best = c; }
    }
    return best.name;
  };

  window.ifdpHexFromColorName = function (name) {
    const n = String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    if (!n) return '';
    const hit = window.IFDP_COLOR_PALETTE.find(c => {
      const cn = c.name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      return cn === n || cn.includes(n) || n.includes(cn.split(' ')[0]);
    });
    return hit ? hit.hex : '';
  };

  window.ifdpBindColorInputs = function (hexId, nameId) {
    const hx = document.getElementById(hexId);
    const nm = document.getElementById(nameId);
    if (!hx || !nm) return;
    hx.oninput = () => { nm.value = window.ifdpColorNameFromHex(hx.value); };
    nm.onchange = () => {
      const matched = window.ifdpHexFromColorName(nm.value);
      if (matched) hx.value = matched;
    };
  };

  const _bootIFDP = () => {
    window.ifdpRegisterSW();
    setTimeout(() => { window.ifdpMaybePromptPush(); }, 1200);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', _bootIFDP);
  else _bootIFDP();
})();
