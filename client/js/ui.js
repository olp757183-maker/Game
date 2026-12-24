/**
 * UI Component & Theme Manager
 */

import i18n from './language.js';
import { sfx, escapeHtml } from './utils.js';
import api from './api.js';

class UIManager {
  constructor() {
    this.initTheme();
    this.initAudioClicks();
  }

  initTheme() {
    const savedTheme = localStorage.getItem('app_theme') || 'dark';
    this.setTheme(savedTheme);
  }

  setTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('app_theme', theme);

    const themeToggleBtn = document.getElementById('theme-toggle-btn');
    if (themeToggleBtn) {
      themeToggleBtn.innerHTML = theme === 'dark' ? '☀️' : '🌙';
      const titleKey = theme === 'dark' ? 'switchToLightMode' : 'switchToDarkMode';
      const titleText = i18n.t(titleKey, theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode');
      themeToggleBtn.setAttribute('title', titleText);
      themeToggleBtn.setAttribute('aria-label', titleText);
    }
  }

  toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') || 'dark';
    const next = current === 'dark' ? 'light' : 'dark';
    this.setTheme(next);
    sfx.click();
  }

  initAudioClicks() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('button, .btn, .nav-link, .game-card');
      if (btn) {
        sfx.click();
      }
    });
  }

  setupModals() {
    // Close modal on backdrop click or close button
    document.addEventListener('click', (e) => {
      if (e.target.classList.contains('modal-backdrop')) {
        this.closeAllModals();
      }
      if (e.target.closest('.modal-close-btn')) {
        this.closeAllModals();
      }
    });

    // Close on ESC
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.closeAllModals();
      }
    });
  }

  openModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.add('active');
      document.body.classList.add('modal-open');
    }
  }

  closeModal(modalId) {
    const modal = document.getElementById(modalId);
    if (modal) {
      modal.classList.remove('active');
    }
    if (!document.querySelector('.modal-backdrop.active, .wild-modal-backdrop.active')) {
      document.body.classList.remove('modal-open');
    }
  }

  closeAllModals() {
    document.querySelectorAll('.modal-backdrop.active, .wild-modal-backdrop.active').forEach(m => m.classList.remove('active'));
    document.body.classList.remove('modal-open');
  }

  setupTabs(containerSelector = '.tabs-container') {
    const containers = document.querySelectorAll(containerSelector);
    containers.forEach(container => {
      const tabs = container.querySelectorAll('.tab-btn');
      const panels = container.querySelectorAll('.tab-panel');

      tabs.forEach(tab => {
        tab.addEventListener('click', () => {
          const target = tab.getAttribute('data-tab');

          tabs.forEach(t => t.classList.remove('active'));
          panels.forEach(p => p.classList.remove('active'));

          tab.classList.add('active');
          const activePanel = container.querySelector(`.tab-panel[data-panel="${target}"]`);
          if (activePanel) activePanel.classList.add('active');
        });
      });
    });
  }

  renderHeaderUser() {
    const userContainer = document.getElementById('header-user-actions');
    const navLinks = document.getElementById('site-nav-links') || document.querySelector('.nav-links');

    const user = api.getUser();
    const isAdmin = Boolean(user && (user.role === 'super_admin' || user.role === 'sub_admin'));

    // 1. Synchronize Admin link in the main navigation list (desktop nav & mobile drawer)
    if (navLinks) {
      let adminLinkEl = document.getElementById('nav-admin-link');
      if (isAdmin) {
        if (!adminLinkEl) {
          const isUl = navLinks.tagName.toLowerCase() === 'ul';
          const linkHtml = `<a href="./admin.html" class="nav-link nav-link-admin" id="nav-admin-link" data-i18n="navAdmin">${i18n.t('navAdmin', '🛡️ الإدارة')}</a>`;
          if (isUl) {
            const li = document.createElement('li');
            li.id = 'nav-admin-li';
            li.innerHTML = linkHtml;
            navLinks.appendChild(li);
          } else {
            const temp = document.createElement('div');
            temp.innerHTML = linkHtml;
            navLinks.appendChild(temp.firstElementChild);
          }
        } else {
          adminLinkEl.setAttribute('data-i18n', 'navAdmin');
          adminLinkEl.textContent = i18n.t('navAdmin', '🛡️ الإدارة');
        }
      } else {
        if (adminLinkEl) {
          const parentLi = adminLinkEl.closest('li') || adminLinkEl;
          parentLi.remove();
        }
      }

      // Add mobile-only user profile & logout strip inside drawer
      let mobileDrawerUser = document.getElementById('mobile-drawer-user-section');
      if (user) {
        if (!mobileDrawerUser) {
          mobileDrawerUser = document.createElement('div');
          mobileDrawerUser.id = 'mobile-drawer-user-section';
          mobileDrawerUser.className = 'mobile-drawer-user-section';
          navLinks.insertBefore(mobileDrawerUser, navLinks.firstChild);
        }
        const isCustomAvatar = Boolean(user.avatar && (user.avatar.startsWith('/') || user.avatar.startsWith('http')));
        const avatarClass = isCustomAvatar ? '' : (user.avatar || 'avatar1');
        const avatarStyle = isCustomAvatar ? `style="background-image: url('${escapeHtml(user.avatar)}'); background-size: cover; background-position: center;"` : '';
        mobileDrawerUser.innerHTML = `
          <div class="drawer-user-card">
            <div class="avatar-badge ${avatarClass}" ${avatarStyle}></div>
            <div class="drawer-user-info">
              <span class="drawer-username">${escapeHtml(user.username)}</span>
              <span class="badge ${user.role === 'super_admin' ? 'badge-primary' : (user.role === 'sub_admin' ? 'badge-info' : 'badge-guest')}" style="font-size: 0.72rem;">
                ${user.role === 'super_admin' ? '👑 Super Admin' : (user.role === 'sub_admin' ? '🛡️ Admin' : (user.isGuest ? i18n.t('guestRoleBadge', 'Guest') : i18n.t('playerRoleBadge', 'لاعب')))}
              </span>
            </div>
            <button class="btn btn-xs btn-outline drawer-logout-btn" id="drawer-logout-btn" data-i18n="navLogout" title="${i18n.t('navLogout')}">${i18n.t('navLogout')}</button>
          </div>
        `;
        document.getElementById('drawer-logout-btn')?.addEventListener('click', () => api.logout());
      } else if (mobileDrawerUser) {
        mobileDrawerUser.remove();
      }
    }

    // 2. Render desktop top bar user actions
    if (userContainer) {
      if (user) {
        const isCustomAvatar = Boolean(user.avatar && (user.avatar.startsWith('/') || user.avatar.startsWith('http')));
        const avatarClass = isCustomAvatar ? '' : (user.avatar || 'avatar1');
        const avatarStyle = isCustomAvatar ? `style="background-image: url('${escapeHtml(user.avatar)}'); background-size: cover; background-position: center;"` : '';
        userContainer.innerHTML = `
          <div class="user-pill desktop-only-user-pill">
            <div class="avatar-badge ${avatarClass}" ${avatarStyle}></div>
            <span class="user-name">${escapeHtml(user.username)}</span>
            ${isAdmin ? `<span class="badge ${user.role === 'super_admin' ? 'badge-primary' : 'badge-info'}" style="font-size: 0.72rem;">${user.role === 'super_admin' ? '👑 Super Admin' : '🛡️ Admin'}</span>` : ''}
            ${user.isGuest ? `<span class="badge badge-guest">${i18n.t('guestRoleBadge', 'ضيف')}</span>` : ''}
          </div>
          <button id="logout-btn" class="btn btn-sm btn-outline desktop-only-btn" data-i18n="navLogout">${i18n.t('navLogout')}</button>
        `;
        document.getElementById('logout-btn')?.addEventListener('click', () => api.logout());
      } else {
        userContainer.innerHTML = `
          <a href="./login.html" class="btn btn-sm btn-outline" data-i18n="navLogin">${i18n.t('navLogin')}</a>
          <a href="./register.html" class="btn btn-sm btn-primary" data-i18n="navRegister">${i18n.t('navRegister')}</a>
        `;
      }
    }
  }

  setupGlobalNav({ skipProfileRefresh = false } = {}) {
    this.renderHeaderUser();

    // Asynchronously refresh user profile from server to guarantee authoritative role/permissions
    if (!skipProfileRefresh && api.getToken()) {
      api.request('/me').then(res => {
        if (res && res.user) {
          api.setUser(res.user);
          this.renderHeaderUser();
        }
      }).catch((err) => {
        if (err && err.status === 401) {
          api.setToken(null);
          api.setUser(null);
          this.renderHeaderUser();
        }
      });
    }

    // Theme Toggle
    const themeBtn = document.getElementById('theme-toggle-btn');
    if (themeBtn) {
      themeBtn.addEventListener('click', () => this.toggleTheme());
    }

    // Language Toggle
    const langBtn = document.getElementById('lang-toggle-btn');
    if (langBtn) {
      langBtn.addEventListener('click', () => {
        const next = i18n.getLanguage() === 'ar' ? 'en' : 'ar';
        i18n.setLanguage(next);
        langBtn.textContent = next === 'ar' ? 'English' : 'العربية';
        this.updateHeaderTooltips();
        this.renderHeaderUser();
        sfx.click();
      });
      langBtn.textContent = i18n.getLanguage() === 'ar' ? 'English' : 'العربية';
    }

    this.updateHeaderTooltips();
    window.addEventListener('languageChanged', () => {
      this.updateHeaderTooltips();
    });

    // Sound Toggle
    const soundBtn = document.getElementById('sound-toggle-btn');
    if (soundBtn) {
      soundBtn.addEventListener('click', () => {
        const isEnabled = sfx.toggleSound();
        soundBtn.innerHTML = isEnabled ? '🔊' : '🔇';
        sfx.click();
      });
      soundBtn.innerHTML = sfx.enabled ? '🔊' : '🔇';
    }

    // Mobile Hamburger Menu Toggle
    const mobileMenuToggle = document.getElementById('mobile-menu-toggle');
    const navLinks = document.getElementById('site-nav-links') || document.querySelector('.nav-links');
    if (mobileMenuToggle && navLinks) {
      mobileMenuToggle.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = navLinks.classList.toggle('mobile-nav-open');
        mobileMenuToggle.textContent = isOpen ? '✕' : '☰';
        mobileMenuToggle.setAttribute('aria-expanded', isOpen);
        if (isOpen && window.scrollY > 40) {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
      });

      // Close mobile menu on nav link click
      navLinks.querySelectorAll('.nav-link').forEach(link => {
        link.addEventListener('click', () => {
          navLinks.classList.remove('mobile-nav-open');
          mobileMenuToggle.textContent = '☰';
          mobileMenuToggle.setAttribute('aria-expanded', 'false');
        });
      });

      // Close on outside click
      document.addEventListener('click', (e) => {
        if (!navLinks.contains(e.target) && !mobileMenuToggle.contains(e.target)) {
          navLinks.classList.remove('mobile-nav-open');
          mobileMenuToggle.textContent = '☰';
          mobileMenuToggle.setAttribute('aria-expanded', 'false');
        }
      });

      // Close on Escape key
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && navLinks.classList.contains('mobile-nav-open')) {
          navLinks.classList.remove('mobile-nav-open');
          mobileMenuToggle.textContent = '☰';
          mobileMenuToggle.setAttribute('aria-expanded', 'false');
        }
      });
    }

    this.setupModals();
  }

  updateHeaderTooltips() {
    const theme = document.documentElement.getAttribute('data-theme') || 'dark';
    const themeBtn = document.getElementById('theme-toggle-btn');
    if (themeBtn) {
      const tTitle = i18n.t(theme === 'dark' ? 'switchToLightMode' : 'switchToDarkMode');
      themeBtn.setAttribute('title', tTitle);
      themeBtn.setAttribute('aria-label', tTitle);
    }
    const soundBtn = document.getElementById('sound-toggle-btn');
    if (soundBtn) {
      const sTitle = i18n.t('toggleSound');
      soundBtn.setAttribute('title', sTitle);
      soundBtn.setAttribute('aria-label', sTitle);
    }
    const menuBtn = document.getElementById('mobile-menu-toggle');
    if (menuBtn) {
      const mTitle = i18n.t('toggleNavigation');
      menuBtn.setAttribute('title', mTitle);
      menuBtn.setAttribute('aria-label', mTitle);
    }
    const storeBtn = document.getElementById('header-store-btn');
    if (storeBtn) {
      const stTitle = i18n.t('navStore');
      storeBtn.setAttribute('title', stTitle);
      storeBtn.setAttribute('aria-label', stTitle);
    }
  }
}

export const ui = new UIManager();
export default ui;
