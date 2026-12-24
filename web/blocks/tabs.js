// Switching between the tabs: which panel is seen and what the common button does.

import { disarm } from '../core/confirm.js';
import { $ } from '../core/dom.js';
import { t } from '../i18n/index.js';

// The bar may be put away to give the picture its width
function showBar(studio) {
    const hidden = studio.values.barHidden;
    document.body.classList.toggle('bar-hidden', hidden);
    const toggle = $('barToggle');
    toggle.textContent = hidden ? '»' : '«';
    toggle.title = hidden ? t('bar.show') : t('bar.hide');
    toggle.setAttribute('aria-expanded', !hidden);
}

// On a phone one row of pages is all there is room for: one section is open at a time
const narrow = () => Boolean(globalThis.matchMedia?.('(max-width: 700px)').matches);

const sections = () => [...$('tabs').querySelectorAll('section')];

// Shows the pages of the sections the user has left open; each one folds on its own
function unfold(studio) {
    const open = narrow() ? studio.values.sectionsOpen.slice(-1) : studio.values.sectionsOpen;
    sections().forEach((section, index) => {
        section.classList.toggle('open', open.includes(index));
        section.querySelector('.section-name').setAttribute('aria-expanded', open.includes(index));
    });
}

// A section stays open or shut as it was left; only the one of the page now shown opens by itself
function setOpen(studio, section, on) {
    const index = sections().indexOf(section);
    const open = narrow() ? [] : studio.values.sectionsOpen.filter((i) => i !== index);
    if (on) open.push(index);
    studio.values.sectionsOpen = open;
    unfold(studio);
}

// The bar of sections: a name opens or shuts its pages, the others and the page stay as they are
export function mountSections(studio) {
    showBar(studio);
    unfold(studio);
    $('homeLink').addEventListener('click', () => studio.showTab('generate'));
    $('barToggle').addEventListener('click', () => {
        studio.values.barHidden = !studio.values.barHidden;
        studio.settings.store();
        showBar(studio);
    });
    for (const section of sections()) {
        section.querySelector('.section-name').addEventListener('click', () => {
            setOpen(studio, section, !section.classList.contains('open'));
            studio.settings.store();
        });
    }
    for (const button of $('tabs').querySelectorAll('[data-tab]')) {
        button.addEventListener('click', () => studio.showTab(button.dataset.tab));
    }
}

export function showTab(studio, id) {
    studio.values.tab = id;
    const holder = $('tabs').querySelector(`[data-tab="${id}"]`)?.closest('section');
    for (const section of sections()) section.classList.toggle('here', section === holder);
    if (holder && !holder.classList.contains('open')) setOpen(studio, holder, true);
    studio.settings.store();
    const { current, pages } = studio;
    for (const page of pages) page.panel.hidden = page !== current;
    document.body.dataset.tab = id;
    studio.stage.work();
    studio.viewer?.closeCompare();
    // The pictures of the studio give way to the cards and results of the lab
    document.body.classList.toggle('lora-tab', id === 'lora' || id === 'library');
    const button = $('generate');
    button.disabled = false;
    button.hidden = !current.label;
    $('runsField').hidden = !current.counted;
    studio.page('generate').endless.show();
    studio.form.showRuns();
    disarm(button);
    button.textContent = current.label ?? '';
    for (const tab of $('tabs').querySelectorAll('[data-tab]')) tab.classList.toggle('chosen', tab.dataset.tab === id);
    for (const page of pages) page.tabChanged();
    studio.components.show();
}
