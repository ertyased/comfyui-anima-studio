// What ComfyUI is drawing and what waits, in a drawer at the right: each run of the page
// with a way to take it back.

import { element } from '../core/dom.js';
import { mainText } from '../data/prompt.js';
import { t } from '../i18n/index.js';

// The runs of the page in the order ComfyUI takes them, and the number of other ones
export function queueRows({ queue_running: running, queue_pending: pending }, ours) {
    const rows = [...running.map((item) => [item, true]), ...[...pending].sort((a, b) => a[0] - b[0]).map((item) => [item, false])];
    const own = rows.filter(([item]) => ours[item[1]]);
    return {
        rows: own.map(([item, active]) => ({ id: item[1], active, ...ours[item[1]] })),
        others: rows.length - own.length,
    };
}

export function initQueue({ panel, toggle, list, getQueue, getPending, onRemove, getOpen, setOpen }) {
    let waiting = null;
    let total = 0;
    // The run being drawn: the share done of its stage, and which stage that is
    let done = { id: null, stage: null, share: 0 };

    function arrange() {
        // Only the user opens and closes it: an empty queue does not push it away
        const open = getOpen();
        panel.hidden = !open;
        toggle.textContent = total ? t('queue.titleCount', { count: total }) : t('queue.title');
        document.body.classList.toggle('running', total > 0);
        toggle.setAttribute('aria-expanded', open);
    }

    function fill(card) {
        const mine = card.dataset.id === done.id;
        card.style.setProperty('--done', `${mine ? done.share * 100 : 0}%`);
        card.querySelectorAll('li').forEach((step, index) => {
            step.classList.toggle('passed', mine && index < done.stage);
            step.classList.toggle('now', mine && index === done.stage);
        });
    }

    function card(row) {
        const box = element('div', { className: row.active ? 'queue-card active' : 'queue-card' });
        box.dataset.id = row.id;
        const title = [row.kind, row.grid?.label].filter(Boolean).join(', ');
        const cancel = element('button', { type: 'button', textContent: '✕', title: row.active ? t('queue.stop') : t('queue.remove') });
        cancel.addEventListener('click', () => {
            cancel.disabled = true;
            onRemove(row);
        });
        box.append(element('b', { textContent: title }), cancel,
            element('p', { textContent: mainText(row.prompt), title: row.prompt ?? '' }));
        if (row.stages) {
            const steps = element('ol');
            steps.append(...row.stages.names.map((name) => element('li', { textContent: name })));
            box.append(steps);
        }
        fill(box);
        return box;
    }

    async function draw() {
        waiting = null;
        const { rows, others } = queueRows(await getQueue(), getPending());
        total = rows.length + others;
        list.replaceChildren(...rows.map(card));
        if (others) list.append(element('p', { className: 'queue-others', textContent: t('queue.others', { count: others }) }));
        if (!total) list.append(element('p', { className: 'queue-others', textContent: t('queue.empty') }));
        arrange();
    }

    toggle.addEventListener('click', () => {
        setOpen(!getOpen());
        arrange();
    });

    return {
        // Several events in a row ask for one reading of the queue
        refresh() {
            waiting ??= setTimeout(() => draw().catch(() => { waiting = null; }), 150);
        },
        // Told of every node that runs; `share` comes with the steps of a sampler
        progress(id, stage, share) {
            const same = done.id === id && (stage === undefined || stage === done.stage);
            done = {
                id,
                stage: stage ?? (same ? done.stage : null),
                share: share ?? (same ? done.share : 0),
            };
            list.querySelectorAll('.queue-card').forEach(fill);
        },
    };
}
