/**
 * Main Landing Page Controller
 */

import api from './api.js';
import ui from './ui.js';
import i18n from './language.js';
import { showToast, sfx } from './utils.js';

document.addEventListener('DOMContentLoaded', () => {
  ui.setupGlobalNav();

  // Play Now button
  const playNowBtn = document.getElementById('hero-play-now-btn');
  if (playNowBtn) {
    playNowBtn.addEventListener('click', () => {
      window.location.href = '/lobby.html';
    });
  }

  // Join Room button on Home (using styled modal instead of window.prompt)
  const joinRoomBtn = document.getElementById('hero-join-room-btn');
  const homeJoinForm = document.getElementById('home-join-room-form');
  const homeJoinInput = document.getElementById('home-join-room-code-input');

  if (joinRoomBtn) {
    joinRoomBtn.addEventListener('click', () => {
      if (homeJoinInput) homeJoinInput.value = '';
      ui.openModal('home-join-room-modal');
      setTimeout(() => homeJoinInput?.focus(), 50);
    });
  }

  if (homeJoinForm) {
    homeJoinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const code = homeJoinInput ? homeJoinInput.value.trim().toUpperCase() : '';
      if (code) {
        window.location.href = `/room/${encodeURIComponent(code)}`;
      }
    });
  }

  // Game Cards Click
  document.querySelectorAll('.featured-game-card').forEach(card => {
    card.addEventListener('click', () => {
      window.location.href = '/lobby.html';
    });
  });
});
