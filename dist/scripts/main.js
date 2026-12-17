(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const hero = document.querySelector('[data-hero-surface]');
  if (hero && !reduceMotion) {
    let frame = 0;
    const updateHero = () => {
      frame = 0;
      const progress = window.innerWidth < 1024
        ? 0
        : Math.max(0, Math.min(1, window.scrollY / 360));
      hero.style.setProperty('--hero-scroll', progress.toFixed(3));
    };
    const queueHeroUpdate = () => {
      if (!frame) frame = window.requestAnimationFrame(updateHero);
    };
    window.addEventListener('scroll', queueHeroUpdate, { passive: true });
    window.addEventListener('resize', queueHeroUpdate, { passive: true });
    updateHero();
  }

  const navToggle = document.querySelector('[data-nav-toggle]');
  const mobileNav = document.querySelector('[data-mobile-nav]');
  if (navToggle && mobileNav) {
    const navIcon = navToggle.querySelector('.material-symbols-sharp');
    const menuLinks = Array.from(mobileNav.querySelectorAll('a'));
    const closeMenu = (returnFocus = false) => {
      mobileNav.classList.remove('is-open');
      mobileNav.hidden = true;
      navToggle.setAttribute('aria-expanded', 'false');
      navToggle.setAttribute('aria-label', 'Open navigation menu');
      if (navIcon) navIcon.textContent = 'menu';
      if (returnFocus) navToggle.focus();
    };

    navToggle.addEventListener('click', () => {
      const open = navToggle.getAttribute('aria-expanded') !== 'true';
      navToggle.setAttribute('aria-expanded', String(open));
      navToggle.setAttribute('aria-label', open ? 'Close navigation menu' : 'Open navigation menu');
      mobileNav.hidden = !open;
      mobileNav.classList.toggle('is-open', open);
      if (navIcon) navIcon.textContent = open ? 'close' : 'menu';
      if (open && menuLinks[0]) menuLinks[0].focus();
    });

    menuLinks.forEach((link) => link.addEventListener('click', () => closeMenu()));
    window.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && navToggle.getAttribute('aria-expanded') === 'true') {
        closeMenu(true);
      }
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth >= 768 && navToggle.getAttribute('aria-expanded') === 'true') closeMenu();
    }, { passive: true });
  }

  const trackedSections = Array.from(document.querySelectorAll('[data-nav-section]'));
  const navLinks = document.querySelectorAll('.site-nav__link[data-nav-key], .mobile-nav__link[data-nav-key]');
  if (trackedSections.length && navLinks.length) {
    const setActiveKey = (activeKey) => {
      navLinks.forEach((link) => {
        const active = link.dataset.navKey === activeKey;
        link.classList.toggle('is-active', active);
        if (active) link.setAttribute('aria-current', activeKey === 'home' ? 'page' : 'location');
        else link.removeAttribute('aria-current');
      });
    };

    const updateActiveSection = () => {
      const marker = window.innerHeight * 0.35;
      const current = trackedSections.find((section) => {
        const bounds = section.getBoundingClientRect();
        return bounds.top <= marker && bounds.bottom > marker;
      });
      if (current) setActiveKey(current.dataset.navSection);
    };

    const observer = new IntersectionObserver(updateActiveSection, {
      rootMargin: '-35% 0px -50% 0px',
      threshold: 0
    });
    trackedSections.forEach((section) => observer.observe(section));
    window.addEventListener('scroll', updateActiveSection, { passive: true });
    updateActiveSection();
  }

  const form = document.querySelector('[data-enquiry-form]');
  if (form) {
    const nameInput = form.querySelector('#contact-name');
    const emailInput = form.querySelector('#contact-email');
    const messageInput = form.querySelector('#contact-message');
    const status = form.querySelector('[data-form-status]');
    const submitButton = form.querySelector('[type="submit"]');
    const fields = [nameInput, emailInput, messageInput].filter(Boolean);
    const touched = new Set();

    const setError = (input, message = '') => {
      const error = form.querySelector(`[data-error-for="${input.id}"]`);
      if (message) {
        input.setAttribute('aria-invalid', 'true');
        if (error) error.textContent = message;
      } else {
        input.removeAttribute('aria-invalid');
        if (error) error.textContent = '';
      }
    };

    const validateField = (input) => {
      const value = input.value.trim();
      let message = '';
      if (!value && input.required) {
        message = `Enter your ${input.name === 'name' ? 'name' : input.name === 'email' ? 'email address' : 'message'}.`;
      } else if (input.type === 'email' && value && !input.validity.valid) {
        message = 'Enter an email address in the form name@example.com.';
      }
      setError(input, message);
      return !message;
    };

    const setStatus = (message, state = 'notice') => {
      if (!status) return;
      status.textContent = message;
      status.dataset.state = state;
      status.hidden = false;
    };

    fields.forEach((input) => {
      input.addEventListener('blur', () => {
        touched.add(input);
        validateField(input);
      });
      input.addEventListener('input', () => {
        if (touched.has(input)) validateField(input);
        if (status) status.hidden = true;
      });
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const invalid = fields.filter((input) => !validateField(input));
      fields.forEach((input) => touched.add(input));
      if (invalid.length) {
        invalid[0].focus();
        return;
      }

      const endpoint = (form.dataset.endpoint || '').trim();
      if (!endpoint) {
        setStatus(`Nothing was sent. Email ${form.dataset.contactEmail || 'the studio'} to send your enquiry.`, 'notice');
        return;
      }

      if (submitButton) {
        submitButton.disabled = true;
        submitButton.setAttribute('aria-busy', 'true');
        submitButton.dataset.idleLabel = submitButton.textContent;
        submitButton.textContent = 'Sending…';
      }
      setStatus('Sending your enquiry.', 'loading');

      try {
        const response = await fetch(endpoint, { method: 'POST', body: new FormData(form) });
        if (!response.ok) throw new Error(`Request failed with status ${response.status}`);
        setStatus('Thank you. We will come back to you within two working days.', 'success');
        form.reset();
        touched.clear();
        fields.forEach((input) => setError(input));
      } catch {
        setStatus('We could not send your enquiry. Try again or email the studio directly.', 'error');
      } finally {
        if (submitButton) {
          submitButton.disabled = false;
          submitButton.removeAttribute('aria-busy');
          submitButton.textContent = submitButton.dataset.idleLabel || 'Send enquiry';
        }
      }
    });
  }

  const deckButton = document.querySelector('[data-deck-pending-btn]');
  const deckNote = document.querySelector('[data-deck-pending-note]');
  if (deckButton && deckNote) {
    deckButton.addEventListener('click', () => {
      deckNote.classList.add('is-visible');
    });
  }
})();
