(() => {
  const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // 1. Desktop Hero Scroll Settling Into Framed Card
  const heroSurface = document.querySelector('[data-hero-surface]');
  if (heroSurface && !prefersReducedMotion) {
    let ticking = false;
    const updateHeroScroll = () => {
      ticking = false;
      if (window.innerWidth < 1024) {
        heroSurface.style.setProperty('--hero-scroll', '0');
        return;
      }
      const progress = Math.max(0, Math.min(1, window.scrollY / 360));
      heroSurface.style.setProperty('--hero-scroll', progress.toFixed(4));
    };

    window.addEventListener('scroll', () => {
      if (!ticking) {
        window.requestAnimationFrame(updateHeroScroll);
        ticking = true;
      }
    }, { passive: true });
    window.addEventListener('resize', updateHeroScroll, { passive: true });
    updateHeroScroll();
  }

  // 2. Mobile Navigation Drawer
  const navToggle = document.querySelector('[data-nav-toggle]');
  const mobileNav = document.querySelector('[data-mobile-nav]');
  if (navToggle && mobileNav) {
    const closeMenu = () => {
      mobileNav.classList.remove('is-open');
      navToggle.setAttribute('aria-expanded', 'false');
      document.body.style.overflow = '';
    };

    navToggle.addEventListener('click', () => {
      const open = mobileNav.classList.toggle('is-open');
      navToggle.setAttribute('aria-expanded', String(open));
      document.body.style.overflow = open ? 'hidden' : '';
    });

    mobileNav.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', closeMenu);
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && mobileNav.classList.contains('is-open')) {
        closeMenu();
        navToggle.focus();
      }
    });
  }

  // 3. Home Section Active Nav Highlight (Home, Services, About, Contact)
  const trackedSections = document.querySelectorAll('[data-nav-section]');
  const navLinks = document.querySelectorAll('.site-nav__link[data-nav-key], .mobile-nav__link[data-nav-key]');
  if (trackedSections.length > 0 && navLinks.length > 0) {
    const setActiveKey = (activeKey) => {
      navLinks.forEach((link) => {
        const isActive = link.dataset.navKey === activeKey;
        if (isActive) {
          link.classList.add('is-active');
        } else {
          link.classList.remove('is-active');
        }

        if (isActive) {
          link.setAttribute('aria-current', activeKey === 'home' ? 'page' : 'location');
        } else {
          link.removeAttribute('aria-current');
        }
      });
    };

    const updateActiveSection = () => {
      const marker = window.innerHeight * 0.35;
      const current = Array.from(trackedSections).find((section) => {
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

  // 4. Contact Form Validation & Submission Feedback
  const form = document.querySelector('[data-enquiry-form]');
  if (form) {
    const nameInput = form.querySelector('#contact-name');
    const emailInput = form.querySelector('#contact-email');
    const messageInput = form.querySelector('#contact-message');
    const statusBox = form.querySelector('[data-form-status]');

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    const setFieldError = (input, message) => {
      const errorEl = form.querySelector(`[data-error-for="${input.id}"]`);
      if (message) {
        input.setAttribute('aria-invalid', 'true');
        if (errorEl) errorEl.textContent = message;
      } else {
        input.removeAttribute('aria-invalid');
        if (errorEl) errorEl.textContent = '';
      }
    };

    const validate = () => {
      let valid = true;
      let firstInvalid = null;

      if (!nameInput.value.trim()) {
        setFieldError(nameInput, 'Enter your name.');
        valid = false;
        firstInvalid = firstInvalid || nameInput;
      } else {
        setFieldError(nameInput, '');
      }

      const emailVal = emailInput.value.trim();
      if (!emailVal || !emailRegex.test(emailVal)) {
        setFieldError(emailInput, 'Enter a valid email address.');
        valid = false;
        firstInvalid = firstInvalid || emailInput;
      } else {
        setFieldError(emailInput, '');
      }

      if (!messageInput.value.trim()) {
        setFieldError(messageInput, 'Tell us briefly what is not working.');
        valid = false;
        firstInvalid = firstInvalid || messageInput;
      } else {
        setFieldError(messageInput, '');
      }

      if (firstInvalid) firstInvalid.focus();
      return valid;
    };

    [nameInput, emailInput, messageInput].forEach((input) => {
      input.addEventListener('input', () => {
        if (input.hasAttribute('aria-invalid')) {
          setFieldError(input, '');
        }
      });
    });

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (!validate()) return;
      if (statusBox) {
        statusBox.classList.add('is-visible');
      }
      form.reset();
    });
  }

  // 5. Studio Deck Pending-File Notice (when PPT not yet uploaded)
  const deckButton = document.querySelector('[data-deck-pending-btn]');
  const deckNote = document.querySelector('[data-deck-pending-note]');
  if (deckButton && deckNote) {
    deckButton.addEventListener('click', () => {
      deckNote.classList.add('is-visible');
    });
  }
})();
