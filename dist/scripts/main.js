(() => {
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const heroSurface = document.querySelector('[data-hero-surface]');
  if (heroSurface && !reduceMotion) {
    let heroFrame = 0;
    const updateHeroScroll = () => {
      heroFrame = 0;
      const progress = window.innerWidth < 1024
        ? 0
        : Math.max(0, Math.min(1, window.scrollY / 360));
      heroSurface.style.setProperty('--hero-scroll', progress.toFixed(3));
    };
    const queueHeroUpdate = () => {
      if (!heroFrame) heroFrame = window.requestAnimationFrame(updateHeroScroll);
    };
    window.addEventListener('scroll', queueHeroUpdate, { passive: true });
    window.addEventListener('resize', queueHeroUpdate, { passive: true });
    updateHeroScroll();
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

  document.querySelectorAll('[data-work-filter]').forEach((filter) => {
    const archiveId = filter.getAttribute('aria-controls');
    const archive = document.getElementById(archiveId);
    const panel = filter.closest('[data-project-filter-panel]');
    const count = document.querySelector(`[data-filter-count="${archiveId}"]`);
    const empty = document.querySelector(`[data-filter-empty="${archiveId}"]`);
    const cards = archive ? Array.from(archive.querySelectorAll('[data-service-ids]')) : [];
    if (!archive || !panel || !cards.length) return;

    panel.hidden = false;
    const updateFilter = () => {
      const service = filter.value;
      let visibleCount = 0;
      cards.forEach((card) => {
        const services = card.dataset.serviceIds.split(/\s+/).filter(Boolean);
        const visible = service === 'all' || services.includes(service);
        card.hidden = !visible;
        if (visible) visibleCount += 1;
      });
      if (count) count.textContent = service === 'all'
        ? `Showing all ${visibleCount} ${visibleCount === 1 ? 'project' : 'projects'}`
        : `Showing ${visibleCount} of ${cards.length} ${cards.length === 1 ? 'project' : 'projects'}`;
      if (empty) empty.hidden = visibleCount !== 0;
    };

    filter.addEventListener('change', updateFilter);
    updateFilter();
  });

  const consentKey = 'brand-marinade-privacy-choice-v1';
  const cookieBanner = document.querySelector('[data-cookie-banner]');
  const cookieStatus = document.querySelector('[data-cookie-status]');
  const cookieSettings = document.querySelector('[data-cookie-settings]');
  const cookieAccept = document.querySelector('[data-cookie-accept]');
  const cookieNecessary = document.querySelector('[data-cookie-necessary]');
  const readConsent = () => {
    try {
      const saved = JSON.parse(window.localStorage.getItem(consentKey) || 'null');
      return saved && saved.necessary === true && typeof saved.analytics === 'boolean' ? saved : null;
    } catch { return null; }
  };

  const sendPageView = () => {
    const page = location.pathname === '/' ? 'home'
      : /^\/projects\/?$/.test(location.pathname) ? 'projects'
        : /^\/projects\/all-projects\/?$/.test(location.pathname) ? 'all-projects'
          : /^\/project\/[^/]+\/?$/.test(location.pathname) ? 'project'
            : null;
    if (page) {
      fetch('/api/analytics/pageview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Analytics-Consent': 'granted' },
        body: JSON.stringify({ page }),
        credentials: 'same-origin',
        mode: 'same-origin',
        keepalive: true
      }).catch(() => {});
    }
  };

  const setConsent = (analytics) => {
    try {
      window.localStorage.setItem(consentKey, JSON.stringify({ necessary: true, analytics, updatedAt: new Date().toISOString() }));
      if (cookieBanner) cookieBanner.hidden = true;
      if (cookieStatus) cookieStatus.textContent = '';
      if (analytics) sendPageView();
    } catch {
      if (cookieStatus) cookieStatus.textContent = 'Your browser could not save this choice. Optional analytics will stay off.';
      if (cookieBanner) cookieBanner.hidden = false;
    }
  };

  if (cookieBanner) {
    const savedConsent = readConsent();
    if (!savedConsent) cookieBanner.hidden = false;
    else if (savedConsent.analytics) sendPageView();
    cookieAccept?.addEventListener('click', () => setConsent(true));
    cookieNecessary?.addEventListener('click', () => setConsent(false));
    cookieSettings?.addEventListener('click', () => {
      cookieBanner.hidden = false;
      cookieAccept?.focus();
    });
  }

  const form = document.querySelector('[data-enquiry-form]');
  if (form) {
    const nameInput = form.querySelector('#contact-name');
    const phoneCountryInput = form.querySelector('#contact-phone-country');
    const phoneInput = form.querySelector('#contact-phone');
    const emailInput = form.querySelector('#contact-email');
    const businessInput = form.querySelector('#contact-business');
    const websiteInput = form.querySelector('#contact-website');
    const serviceInput = form.querySelector('#contact-service');
    const detailsInput = form.querySelector('#contact-business-details');
    const messageInput = form.querySelector('#contact-message');
    const consentInput = form.querySelector('#contact-consent');
    const status = form.querySelector('[data-form-status]');
    const whatsappFollowup = form.querySelector('[data-form-whatsapp]');
    const submitButton = form.querySelector('[type="submit"]');
    const fields = [nameInput, phoneCountryInput, phoneInput, emailInput, businessInput, websiteInput, serviceInput, detailsInput, messageInput].filter(Boolean);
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
      if (input.type === 'checkbox') {
        const message = input.required && !input.checked ? 'Please agree so we can use these details to reply.' : '';
        setError(input, message);
        return !message;
      }
      const value = input.value.trim();
      let message = '';
      if (!value && input.required) {
        const labels = { name: 'name', phoneCountry: 'a country calling code', phone: 'phone number', email: 'email address', businessName: 'business name', service: 'a service', businessDetails: 'a short description of the business', message: 'a message' };
        message = `Enter ${labels[input.name] || 'a value'}.`;
      } else if (input.type === 'email' && value && !input.validity.valid) {
        message = 'Enter an email address in the form name@example.com.';
      } else if (input.type === 'tel' && value) {
        const digits = value.replace(/\D/g, '');
        if (!/^\+?[0-9\s().-]+$/.test(value) || digits.length < 4 || digits.length > 15) message = 'Enter a phone number with 4 to 15 digits. The server will validate it for the selected region.';
      } else if (input.type === 'url' && value && !input.validity.valid) {
        message = 'Enter a website address beginning with https:// or http://.';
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
    consentInput?.addEventListener('change', () => {
      validateField(consentInput);
      if (status) status.hidden = true;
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

      if (consentInput && !validateField(consentInput)) {
        consentInput.focus();
        return;
      }

      let endpointUrl;
      try {
        endpointUrl = new URL(endpoint, window.location.href);
      } catch {
        setStatus('The enquiry form is not connected. Email the studio instead.', 'error');
        return;
      }
      if (!['http:', 'https:'].includes(endpointUrl.protocol) || endpointUrl.origin !== window.location.origin) {
        setStatus('The enquiry form is not connected securely. Email the studio instead.', 'error');
        return;
      }

      if (submitButton) {
        submitButton.disabled = true;
        submitButton.setAttribute('aria-busy', 'true');
        submitButton.dataset.idleLabel = submitButton.textContent;
        submitButton.textContent = 'Sending…';
      }
      setStatus('Sending your enquiry.', 'loading');
      if (whatsappFollowup) whatsappFollowup.hidden = true;

      try {
        const response = await fetch(endpointUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            name: nameInput.value.trim(),
            phone: phoneInput.value.trim(),
            phoneCountry: phoneCountryInput.value,
            email: emailInput.value.trim(),
            businessName: businessInput.value.trim(),
            website: websiteInput.value.trim(),
            service: serviceInput.value,
            businessDetails: detailsInput.value.trim(),
            message: messageInput.value.trim(),
            consent: Boolean(consentInput?.checked)
          }),
          credentials: 'same-origin',
          mode: 'same-origin',
          redirect: 'error'
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.received) {
          const requestError = new Error(result.error || `Request failed with status ${response.status}`);
          requestError.field = result.field;
          throw requestError;
        }
        const delivery = result.delivery || {};
        const sent = [delivery.email === 'sent' ? 'email' : '', delivery.whatsapp === 'sent' ? 'WhatsApp' : ''].filter(Boolean);
        const notSent = [delivery.email !== 'sent' ? 'email' : '', delivery.whatsapp !== 'sent' ? 'WhatsApp' : ''].filter(Boolean);
        let confirmation = 'Your enquiry was saved.';
        if (sent.length) confirmation += ` Sent to the studio by ${sent.join(' and ')}.`;
        if (notSent.length) confirmation += ` ${notSent.join(' and ')} delivery is not configured or could not be completed; your enquiry is saved locally.`;
        setStatus(confirmation, 'success');
        if (whatsappFollowup && result.whatsappUrl) {
          whatsappFollowup.href = result.whatsappUrl;
          whatsappFollowup.hidden = delivery.whatsapp === 'sent';
        }
        form.reset();
        touched.clear();
        fields.forEach((input) => setError(input));
        if (consentInput) setError(consentInput);
      } catch (error) {
        const fieldIds = {
          name: 'contact-name', phoneCountry: 'contact-phone-country', phone: 'contact-phone', email: 'contact-email',
          businessName: 'contact-business', website: 'contact-website', service: 'contact-service',
          businessDetails: 'contact-business-details', message: 'contact-message', consent: 'contact-consent'
        };
        const invalidFieldId = fieldIds[error.field];
        const invalidField = invalidFieldId ? form.querySelector(`#${invalidFieldId}`) : null;
        if (invalidField) {
          touched.add(invalidField);
          setError(invalidField, error.message);
          invalidField.focus();
        }
        setStatus(error.message || 'We could not send your enquiry. Try again or email the studio directly.', 'error');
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
