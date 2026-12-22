// The library of LoRAs: every one of them with filters and its card, downloading by a
// Civitai link, and keeping the folders in order.

import { DRAGGED, drawFolders } from '../blocks/folder-tree.js';
import { LoraCard } from '../blocks/lora-card.js';
import { loraServer } from '../comfy/loras.js';
import { $, button, element, fill } from '../core/dom.js';
import { confirmed } from '../core/confirm.js';
import { choicesOf, commonTags, folderTree, libraryView, linksOf, repoint } from '../data/lora-list.js';
import { Page } from './page.js';
import { t } from '../i18n/index.js';

const POLL_MS = 1000;
const FILTERS = { query: 'shelfSearch', base: 'libraryBase', tag: 'libraryTag', sort: 'librarySort' };
const STATES = { waiting: t('download.state.waiting'), loading: t('download.state.loading'), done: t('download.state.done'), error: t('download.state.error'), cancelled: t('download.state.cancelled') };

const megabytes = (bytes) => `${Math.round(bytes / 1e6)} ${t('unit.mb')}`;
const running = (job) => job.state === 'waiting' || job.state === 'loading';

export class LibraryPage extends Page {
    #card = null;
    // What was found behind each link: its row, the version select and the mark
    #batch = [];
    // The LoRA folders with their subfolders
    #roots = [];
    // Counts the searches, so that an older one stops
    #searches = 0;
    #timer = null;
    // Downloads seen finished, so that the list is read again once for each
    #done = new Set();

    constructor(studio) {
        super(studio, 'library', 'tabLibrary');
    }

    mount() {
        this.#card = new LoraCard(this.studio, $('loraCard'), {
            onEnlarge: (name) => this.windowCard(name),
            // The card may have moved the LoRA, which changes what the folders hold
            onChanged: () => this.#loadFolders(),
            onClose: () => {
                $('loraCard').hidden = true;
                this.#markOpen();
            },
        });
        // The fields stand in the form of the page: Enter must not start a generation
        this.panel.addEventListener('keydown', (event) => event.key === 'Enter' && event.target.matches('input') && event.preventDefault());
        const keep = () => {
            const typed = Object.entries(FILTERS).map(([key, id]) => [key, $(id).value]);
            this.values.shelf = { ...Object.fromEntries(typed), folder: this.values.shelf.folder, favorite: $('libraryFavorite').checked };
            this.studio.settings.store();
            this.#draw();
        };
        for (const id of Object.values(FILTERS)) $(id).addEventListener(id === 'shelfSearch' ? 'input' : 'change', keep);
        $('libraryFavorite').addEventListener('change', keep);

        $('downloadFind').addEventListener('click', () => this.#find());
        $('downloadClear').addEventListener('click', () => this.#clear());
        $('downloadRoot').addEventListener('change', () => this.#offerFolders());
        $('downloadStart').addEventListener('click', () => this.#start());

        $('folderCreate').addEventListener('click', () => this.#makeFolder());
        $('folderName').addEventListener('keydown', (event) => event.key === 'Enter' && this.#makeFolder());
        $('folderRemove').addEventListener('click', () => this.#removeFolder());

        $('libraryUnknown').addEventListener('click', () => this.#fetchUnknown());
        $('libraryUpdates').addEventListener('click', () => this.#updates());
        $('libraryDuplicates').addEventListener('click', () => this.#duplicates());
        $('libraryTrash').addEventListener('click', () => this.#trash());
    }

    tabChanged() {
        if (this.studio.values.tab === 'library') this.#open();
    }

    // Opens the card of a LoRA at the side of the library
    openCard(name) {
        $('loraCard').hidden = false;
        this.#card.show(name).then(() => this.#markOpen());
    }

    // The card of a LoRA in a window of its own, over whatever page is open
    windowCard(name) {
        const dialog = element('dialog', { className: 'lora-dialog' });
        const holder = element('div');
        dialog.append(holder);
        dialog.addEventListener('click', (event) => event.target === dialog && dialog.close());
        dialog.addEventListener('close', () => dialog.remove());
        const card = new LoraCard(this.studio, holder, { onClose: () => dialog.close() });
        document.body.append(dialog);
        dialog.showModal();
        card.show(name);
    }

    #say(text) {
        $('libraryNote').textContent = text;
    }

    async #open() {
        try {
            await this.studio.lora.refresh();
        } catch (error) {
            this.#say(t('library.listFailed', { error: error.message }));
            return;
        }
        this.#draw();
        this.#poll();
        await this.#loadFolders();
    }

    // The empty folders are known to the server only
    async #loadFolders() {
        try {
            this.#roots = await loraServer.folders();
        } catch (error) {
            this.#say(error.message);
            return;
        }
        const roots = this.#roots.map((each) => each.root);
        fill($('downloadRoot'), roots, $('downloadRoot').value);
        fill($('folderRoot'), roots, $('folderRoot').value);
        this.#offerFolders();
        this.#draw();
    }

    // The choices of the filters follow what there is
    #offer(items) {
        const kept = this.values.shelf;
        const select = (key, all, values) => {
            const field = $(FILTERS[key]);
            field.replaceChildren(new Option(all, field.dataset.all ?? ''), ...values.map((value) => new Option(value || t('library.rootFolder'), value)));
            if ([...field.options].some((option) => option.value === kept[key])) field.value = kept[key];
        };
        select('base', t('library.allModels'), choicesOf(items, (item) => (item.base ? [item.base] : [])));
        select('tag', t('library.allTags'), commonTags(items));
        $('shelfSearch').value = kept.query;
        $('librarySort').value = kept.sort;
        $('libraryFavorite').checked = kept.favorite;
    }

    #draw() {
        const { lora } = this.studio;
        const { items } = lora;
        this.#offer(items);
        const filters = Object.fromEntries(Object.entries(FILTERS).map(([key, id]) => [key, $(id).value]));
        this.#drawFolders(items);
        const shown = libraryView(items, { ...filters, folder: this.values.shelf.folder, favorite: $('libraryFavorite').checked });
        const used = new Set(this.values.loras.map((each) => each.name));
        $('libraryCards').replaceChildren(...shown.map((item) => {
            const cell = element('div', { className: 'library-cell' });
            cell.dataset.name = item.name;
            const card = lora.card(item, `${item.favorite ? '★ ' : ''}${item.title}`);
            card.addEventListener('click', () => this.openCard(item.name));
            const on = used.has(item.name);
            const add = button(on ? '✓' : '+', () => this.studio.page('generate').toggleLora(item.name, () => this.#draw()));
            add.className = 'library-add';
            add.title = on ? t('lora.removeFromGen') : t('lora.addToGen');
            add.setAttribute('aria-pressed', on);
            // A card is dragged to a folder of the tree
            cell.draggable = true;
            cell.addEventListener('dragstart', (event) => event.dataTransfer.setData(DRAGGED, item.file));
            const picture = card.querySelector('img');
            if (picture) picture.draggable = false;
            cell.append(card, add);
            return cell;
        }));
        $('shelfCount').textContent = t('library.shown', { shown: shown.length, total: items.length });
        this.#say(items.length ? (shown.length ? '' : t('library.noMatch')) : t('library.empty'));
        this.#markOpen();
    }

    #markOpen() {
        const open = $('loraCard').hidden ? null : this.#card.name;
        for (const cell of $('libraryCards').children) cell.classList.toggle('open', cell.dataset.name === open);
    }

    // ---- folders

    #drawFolders(items) {
        const tree = folderTree(this.#roots.flatMap((each) => each.folders), items);
        const find = (node, path) => (node.path === path ? node : node.children.map((each) => find(each, path)).find(Boolean));
        const { shelf } = this.values;
        // A folder kept from before may be gone; until the server has told of the folders, it may be an empty one
        if (shelf.folder !== '*' && this.#roots.length && !find(tree, shelf.folder)) shelf.folder = '*';
        const chosen = shelf.folder;
        drawFolders($('folderTree'), tree, {
            chosen,
            closed: this.values.shelfClosed,
            onChoose: (path) => {
                shelf.folder = path;
                this.studio.settings.store();
                this.#draw();
            },
            onFold: () => {
                this.studio.settings.store();
                this.#draw();
            },
            onDrop: (file, path) => this.#move(file, path),
        });
        const picked = chosen !== '*' && chosen !== '' && find(tree, chosen);
        $('folderRemove').hidden = !picked || picked.count > 0 || picked.children.length > 0;
        $('folderRoot').hidden = this.#roots.length < 2;
    }

    // Where a new folder goes: into the chosen one, else into the root
    #parent() {
        const { folder } = this.values.shelf;
        return folder === '*' ? '' : folder;
    }

    async #makeFolder() {
        const name = $('folderName').value.trim();
        if (!name) return;
        const parent = this.#parent();
        const root = parent ? this.#roots.find((each) => each.folders.includes(parent))?.root : $('folderRoot').value;
        try {
            this.values.shelf.folder = await loraServer.makeFolder(root, parent, name);
        } catch (error) {
            $('folderNote').textContent = error.message;
            return;
        }
        const folded = this.values.shelfClosed.indexOf(parent);
        if (folded >= 0) this.values.shelfClosed.splice(folded, 1);
        this.studio.settings.store();
        $('folderName').value = '';
        $('folderNote').textContent = '';
        await this.#loadFolders();
    }

    async #removeFolder() {
        if (!confirmed($('folderRemove'), t('common.confirmDelete'))) return;
        const { folder } = this.values.shelf;
        try {
            await loraServer.dropFolder(folder);
        } catch (error) {
            $('folderNote').textContent = error.message;
            return;
        }
        this.values.shelf.folder = folder.slice(0, Math.max(folder.lastIndexOf('/'), 0));
        this.studio.settings.store();
        $('folderNote').textContent = '';
        await this.#loadFolders();
    }

    // Moves a LoRA into `folder` of the root it lies in; the choices of the studio follow
    async #move(file, folder) {
        const item = this.studio.lora.items.find((each) => each.file === file);
        if (!item || item.folder === folder) return;
        const open = !$('loraCard').hidden && this.#card.name === item.name;
        let name;
        try {
            ({ name } = await loraServer.move(file, null, folder));
        } catch (error) {
            $('folderNote').textContent = error.message;
            return;
        }
        repoint(this.values, item.name, name);
        this.studio.settings.store();
        $('folderNote').textContent = t('library.moved', { title: item.title, folder: folder || t('library.rootFolder') });
        await this.studio.page('generate').reloadLoras();
        if (open) await this.#card.show(name);
        await this.#loadFolders();
    }

    // ---- downloading

    // Each link is looked up in turn, and its row says what was found
    async #find() {
        const links = linksOf($('downloadUrl').value);
        if (!links.length) {
            $('downloadNote').textContent = t('download.pasteLinks');
            return;
        }
        const search = ++this.#searches;
        this.#batch = [];
        $('downloadList').replaceChildren();
        $('downloadChoice').hidden = false;
        $('downloadStart').disabled = true;
        for (const [index, url] of links.entries()) {
            $('downloadNote').textContent = t('download.asking', { n: index + 1, total: links.length });
            let found;
            try {
                found = await loraServer.resolve(url);
            } catch (error) {
                found = { error: error.message };
            }
            if (search !== this.#searches) return;
            this.#addFound(url, found);
        }
        $('downloadNote').textContent = '';
    }

    #addFound(url, { title = url, versions = [], chosen, error }) {
        const row = element('div', { className: 'download-found' });
        const item = { url, row, mark: element('input', { type: 'checkbox' }), select: element('select'), versions };
        const note = element('small');
        const tell = () => {
            const version = this.#versionOf(item);
            item.mark.disabled = !version || version.installed;
            item.mark.checked = !item.mark.disabled;
            note.textContent = error ?? (!version ? t('download.noFile') : version.installed ? t('download.have')
                : version.words.length ? t('download.words', { words: version.words.join(', ') }) : '');
            this.#countMarked();
        };
        item.select.replaceChildren(...versions.map((version) => new Option(`${version.name} (${version.base}, ${megabytes(version.size)})`, version.id)));
        item.select.value = chosen;
        item.select.hidden = !versions.length;
        item.select.setAttribute('aria-label', t('download.version', { title }));
        item.select.addEventListener('change', tell);
        item.mark.addEventListener('change', () => this.#countMarked());
        const name = element('label', { className: 'check' });
        name.append(item.mark, title);
        row.append(name, item.select, note);
        this.#batch.push(item);
        $('downloadList').append(row);
        tell();
    }

    #versionOf(item) {
        return item.versions.find((version) => String(version.id) === item.select.value);
    }

    #marked() {
        return this.#batch.filter((item) => item.mark.checked);
    }

    #countMarked() {
        const marked = this.#marked();
        const size = marked.reduce((sum, item) => sum + (this.#versionOf(item)?.size ?? 0), 0);
        $('downloadStart').textContent = marked.length > 1 ? t('download.startMany', { count: marked.length, size: megabytes(size) }) : t('download.start');
        $('downloadStart').disabled = !marked.length;
    }

    #offerFolders() {
        const root = this.#roots.find((each) => each.root === $('downloadRoot').value);
        $('downloadFolders').replaceChildren(...(root?.folders ?? []).map((value) => element('option', { value })));
    }

    // Queues what is marked; a refused one stays in the list with its reason
    async #start() {
        this.#searches++;
        $('downloadStart').disabled = true;
        const refused = [];
        for (const item of this.#marked()) {
            try {
                await loraServer.download(this.#versionOf(item).id, $('downloadRoot').value, $('downloadFolder').value);
                item.row.remove();
                this.#batch.splice(this.#batch.indexOf(item), 1);
            } catch (error) {
                item.row.querySelector('small').textContent = error.message;
                refused.push(item.url);
            }
        }
        $('downloadUrl').value = refused.join('\n');
        $('downloadNote').textContent = refused.length ? t('download.notQueued', { count: refused.length }) : '';
        $('downloadChoice').hidden = !refused.length;
        this.#countMarked();
        this.#poll();
    }

    // Takes the finished and failed downloads off the list
    async #clear() {
        const jobs = await loraServer.downloads().catch(() => []);
        await Promise.all(jobs.filter((job) => !running(job)).map((job) => loraServer.cancel(job.id).catch(() => {})));
        this.#poll();
    }

    // Follows the downloads while any of them goes on
    async #poll() {
        clearTimeout(this.#timer);
        let jobs;
        try {
            jobs = await loraServer.downloads();
        } catch {
            return;
        }
        $('downloadJobs').replaceChildren(...jobs.map((job) => this.#jobRow(job)));
        $('downloadClear').hidden = jobs.filter((job) => !running(job)).length < 2;
        const finished = jobs.filter((job) => job.state === 'done' && !this.#done.has(job.id));
        if (finished.length) {
            finished.forEach((job) => this.#done.add(job.id));
            await this.studio.lora.refresh().catch(() => {});
            // A download may have made its folder
            await this.#loadFolders();
        }
        if (jobs.some(running)) this.#timer = setTimeout(() => this.#poll(), POLL_MS);
    }

    #jobRow(job) {
        const made = element('div', { className: 'download-job' });
        const state = job.state === 'loading' ? t('download.progress', { done: megabytes(job.done), total: megabytes(job.total) }) : (job.error && t(job.error, job.errorParams)) || STATES[job.state];
        const stop = button('✕', async () => {
            await loraServer.cancel(job.id).catch(() => {});
            this.#poll();
        });
        stop.title = running(job) ? t('download.cancel') : t('download.removeRow');
        made.append(element('span', { textContent: job.title }), stop, element('small', { textContent: state }));
        if (job.state === 'loading' && job.total) made.append(element('progress', { max: job.total, value: job.done }));
        return made;
    }

    // ---- order

    #report(text, ...rows) {
        $('orderNote').textContent = text;
        $('orderList').replaceChildren(...rows);
    }

    #line(text, ...actions) {
        const made = element('div', { className: 'order-line' });
        made.append(element('span', { textContent: text }), ...actions);
        return made;
    }

    async #fetchUnknown() {
        const unknown = this.studio.lora.items.filter((item) => !item.known);
        if (!unknown.length) return this.#report(t('order.allKnown'));
        let found = 0;
        for (const [index, item] of unknown.entries()) {
            this.#report(t('order.askingOne', { n: index + 1, total: unknown.length, title: item.title }));
            try {
                await loraServer.fetchInfo(item.file);
                found++;
            } catch (error) {
                // A file Civitai does not know is no reason to stop
                if (error.code !== 'server.civitaiNoFile') return this.#report(error.message);
            }
        }
        await this.studio.lora.refresh();
        this.#draw();
        return this.#report(t('order.found', { found, total: unknown.length }));
    }

    async #updates() {
        this.#report(t('order.askingAll'));
        try {
            const { asked, found } = await loraServer.updates();
            const look = (links) => {
                $('downloadBlock').open = true;
                $('downloadUrl').value = links.join('\n');
                this.#find();
            };
            this.#report(
                t('order.checked', { asked, found: found.length }),
                ...(found.length > 1 ? [button(t('order.pickAll', { count: found.length }), () => look(found.map((item) => item.link)))] : []),
                ...found.map((item) => this.#line(
                    `${item.title}: ${item.version}`,
                    button(t('download.start'), () => look([item.link])),
                    button(t('library.card'), () => this.openCard(this.studio.lora.nameOfFile(item.file))),
                )),
            );
        } catch (error) {
            this.#report(error.message);
        }
    }

    async #duplicates() {
        this.#report(t('order.comparing'));
        try {
            const groups = await loraServer.duplicates();
            this.#report(groups.length ? t('order.groups', { count: groups.length }) : t('order.noDuplicates'),
                ...groups.flatMap((group, index) => group.map((item) => this.#line(
                    `${index + 1}. ${item.path}`, button(t('library.card'), () => this.openCard(item.name))))));
        } catch (error) {
            this.#report(error.message);
        }
    }

    async #trash() {
        try {
            const items = await loraServer.trash();
            this.#report(items.length ? t('order.inTrash') : t('order.trashEmpty'), ...items.map((item) => this.#line(
                `${item.name}, ${megabytes(item.size)}`,
                button(t('order.restore'), async () => {
                    try {
                        await loraServer.restore(item.root, item.id);
                        await this.studio.lora.refresh();
                        this.#draw();
                        await this.#trash();
                    } catch (error) {
                        this.#report(error.message);
                    }
                }),
            )));
        } catch (error) {
            this.#report(error.message);
        }
    }
}
