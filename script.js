// Simple SPA: Category-based Todo List (no build tools)
// Modules are implemented in this single file for simplicity.

// ---------------- utils.js ----------------
// Набор вспомогательных чистых функций без побочных эффектов
const utils = (() => {
    // Генерация уникального идентификатора с префиксом для сущностей (категории/задачи)
    function uid(prefix) {
        const rnd = Math.random().toString(36).slice(2, 8);
        return `${prefix}_${Date.now().toString(36)}_${rnd}`;
    }
    // Безопасный вывод текста в HTML (экранирование опасных символов)
    function escapeHTML(str) {
        const map = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
        return String(str).replace(/[&<>"']/g, (m) => map[m]);
    }
    // Сортировка задач: сначала невыполненные (по дате создания), затем выполненные
    function sortTasks(tasks) {
        // Incomplete first (by createdAt asc), then done (createdAt asc)
        return [...tasks].sort((a, b) => {
            if (a.done !== b.done) return a.done ? 1 : -1;
            return a.createdAt - b.createdAt;
        });
    }
    return { uid, escapeHTML, sortTasks };
})();

// ---------------- validators.js ----------------
// Простые проверки пользовательского ввода
const validators = (() => {
    // Проверка имени категории: длина и отсутствие дублей (без учета регистра)
    function validateCategoryName(name, existingNamesLower) {
        const trimmed = String(name || '').trim();
        if (trimmed.length < 2 || trimmed.length > 40) return { ok: false, msg: 'От 2 до 40 символов' };
        if (existingNamesLower && existingNamesLower.has(trimmed.toLowerCase())) return { ok: false, msg: 'Категория уже существует' };
        return { ok: true };
    }
    // Проверка названия задачи: допустимая длина
    function validateTaskTitle(title) {
        const t = String(title || '').trim();
        if (t.length < 2 || t.length > 140) return { ok: false, msg: 'От 2 до 140 символов' };
        return { ok: true };
    }
    return { validateCategoryName, validateTaskTitle };
})();

// ---------------- storage.js ----------------
// Работа с localStorage: загрузка/сохранение состояния и миграция схемы
const storage = (() => {
    // Ключ для хранения состояния в localStorage
    const KEY = 'todo.v1';
    // Подписчики на изменения состояния (после сохранения)
    const subscribers = new Set();

    // Загрузка состояния из localStorage с безопасной миграцией
    function load() {
        try {
            const raw = localStorage.getItem(KEY);
            if (!raw) return migrate(null);
            const parsed = JSON.parse(raw);
            return migrate(parsed);
        } catch (err) {
            console.error('load error', err);
            return migrate(null);
        }
    }

    // Сохранение состояния и оповещение подписчиков
    function save(state) {
        try {
            localStorage.setItem(KEY, JSON.stringify(state));
            subscribers.forEach((fn) => fn(state));
        } catch (err) {
            ui.showBanner('Не удалось сохранить данные. Проверьте настройки браузера');
        }
    }

    // Подписка на сохранения состояния; возвращает функцию для отписки
    function subscribe(fn) { subscribers.add(fn); return () => subscribers.delete(fn); }

    // Миграция/инициализация структуры данных до актуальной версии
    function migrate(raw) {
        if (!raw) {
            return {
                meta: { version: 1, collapsedByCategoryId: {} },
                categories: [],
                tasks: []
            };
        }
        if (!raw.meta || raw.meta.version !== 1) {
            // For future schema versions
            raw.meta = { version: 1, collapsedByCategoryId: (raw.meta && raw.meta.collapsedByCategoryId) || {} };
        }
        return raw;
    }

    return { load, save, subscribe, migrate };
})();

// ---------------- model.js ----------------
// Бизнес-логика приложения: операции над состоянием (CRUD для категорий и задач)
const model = (() => {
    // Текущее состояние приложения (в памяти), загружается из storage
    let state = storage.load();

    // Получить текущее состояние (read-only по контракту потребителя)
    function getState() { return state; }
    // Установить новое состояние и сохранить его в storage
    function setState(next) { state = next; storage.save(state); }

    // Получить отсортированный список категорий
    function getCategories() { return [...state.categories].sort((a, b) => a.order - b.order); }
    // Получить задачи конкретной категории с сортировкой
    function getTasksByCategory(categoryId) { return utils.sortTasks(state.tasks.filter(t => t.categoryId === categoryId)); }

    // Добавить новую категорию (с валидацией уникальности и длины)
    function addCategory(name) {
        const names = new Set(state.categories.map(c => c.name.toLowerCase()));
        const v = validators.validateCategoryName(name, names);
        if (!v.ok) return v;
        const id = utils.uid('cat');
        const cat = { id, name: name.trim(), createdAt: Date.now(), order: state.categories.length };
        setState({ ...state, categories: [...state.categories, cat] });
        return { ok: true, id };
    }

    // Переименовать категорию (с проверками)
    function renameCategory(id, name) {
        const names = new Set(state.categories.filter(c => c.id !== id).map(c => c.name.toLowerCase()));
        const v = validators.validateCategoryName(name, names);
        if (!v.ok) return v;
        const categories = state.categories.map(c => c.id === id ? { ...c, name: name.trim() } : c);
        setState({ ...state, categories });
        return { ok: true };
    }

    // Удалить категорию и все её задачи; очистить признак свёрнутости
    function removeCategory(id) {
        const categories = state.categories.filter(c => c.id !== id);
        const tasks = state.tasks.filter(t => t.categoryId !== id);
        const meta = { ...state.meta };
        delete meta.collapsedByCategoryId[id];
        setState({ ...state, categories, tasks, meta });
        return { ok: true };
    }

    // Добавить задачу в категорию (с валидацией)
    function addTask(categoryId, title) {
        const v = validators.validateTaskTitle(title);
        if (!v.ok) return v;
        const id = utils.uid('t');
        const now = Date.now();
        const task = { id, categoryId, title: title.trim(), done: false, createdAt: now, updatedAt: now };
        setState({ ...state, tasks: [...state.tasks, task] });
        return { ok: true, id };
    }

    // Переключить статус выполнения задачи
    function toggleTask(id) {
        const tasks = state.tasks.map(t => t.id === id ? { ...t, done: !t.done, updatedAt: Date.now() } : t);
        setState({ ...state, tasks });
        return { ok: true };
    }

    // Переименовать задачу (с валидацией)
    function renameTask(id, title) {
        const v = validators.validateTaskTitle(title);
        if (!v.ok) return v;
        const tasks = state.tasks.map(t => t.id === id ? { ...t, title: title.trim(), updatedAt: Date.now() } : t);
        setState({ ...state, tasks });
        return { ok: true };
    }

    // Удалить задачу по id
    function removeTask(id) {
        const tasks = state.tasks.filter(t => t.id !== id);
        setState({ ...state, tasks });
        return { ok: true };
    }

    // Запомнить, свёрнута ли категория, в meta (для UX)
    function setCollapsed(categoryId, collapsed) {
        setState({ ...state, meta: { ...state.meta, collapsedByCategoryId: { ...state.meta.collapsedByCategoryId, [categoryId]: !!collapsed } } });
    }

    return { getState, getCategories, getTasksByCategory, addCategory, renameCategory, removeCategory, addTask, toggleTask, renameTask, removeTask, setCollapsed };
})();

// ---------------- view.js ----------------
// Представление: рендерит состояние в DOM и делает частичные обновления
const view = (() => {
    // Кешируем ссылки на элементы управления и контейнеры
    const els = {
        categoryList: document.getElementById('categoryList'),
        selectCategory: document.getElementById('selectCategory'),
        deleteCategory: document.getElementById('deleteCategory'),
        btnDeleteCategory: document.getElementById('btnDeleteCategory'),
        newCategory: document.getElementById('newCategory'),
        btnCreateCategory: document.getElementById('btnCreateCategory'),
        newTask: document.getElementById('newTask'),
        btnCreateTask: document.getElementById('btnCreateTask')
    };

    // Рендер панели управления (селекты и доступность кнопок)
    function renderControls(state) {
        // dropdowns
        const options = model.getCategories().map(c => `<option value="${c.id}">${utils.escapeHTML(c.name)}</option>`);
        els.selectCategory.innerHTML = options.length ? `<option value="" disabled selected>Выберите категорию</option>${options.join('')}` : '<option value="" disabled selected>Нет категорий</option>';
        els.deleteCategory.innerHTML = options.length ? `<option value="" disabled selected>Выберите категорию</option>${options.join('')}` : '<option value="" disabled selected>Нет категорий</option>';
        els.btnDeleteCategory.disabled = !model.getCategories().length;
    }

    // Полный рендер списка категорий
    function renderCategoryList(state) {
        const categories = model.getCategories();
        if (!categories.length) {
            els.categoryList.innerHTML = '';
            return;
        }
        els.categoryList.innerHTML = categories.map(renderCategory).join('');
    }

    // Шаблон одной категории с задачами
    function renderCategory(category) {
        const collapsed = !!model.getState().meta.collapsedByCategoryId[category.id];
        const tasks = model.getTasksByCategory(category.id);
        const bodyHidden = collapsed ? ' hidden' : '';
        const expanded = collapsed ? 'false' : 'true';
        return `
<article class="category" data-id="${category.id}">
  <header class="category__header">
    <h2 class="category__title" data-role="cat-title" tabindex="0">${utils.escapeHTML(category.name)}</h2>
    <div class="category__actions">
      <button class="btn btn--ghost" data-action="rename-cat" aria-label="Переименовать категорию">✏️</button>
      <button class="btn btn--ghost" data-action="toggle" aria-expanded="${expanded}" aria-controls="body_${category.id}">▾</button>
    </div>
  </header>
  <div class="category__body" id="body_${category.id}"${bodyHidden}>
    <ul class="task-list">
      ${tasks.map(renderTask).join('')}
    </ul>
  </div>
</article>`;
    }

    // Шаблон одной строки задачи
    function renderTask(task) {
        const doneClass = task.done ? ' task--done' : '';
        return `
<li class="task${doneClass}" data-id="${task.id}">
  <input type="checkbox" class="task__check" ${task.done ? 'checked' : ''} aria-label="Отметить выполненной">
  <div class="task__title" data-role="task-title" tabindex="0">${utils.escapeHTML(task.title)}</div>
  <div class="task__actions">
    <button class="btn btn--ghost" data-action="rename-task" aria-label="Переименовать">✏️</button>
    <button class="btn btn--ghost" data-action="delete-task" aria-label="Удалить">🗑</button>
  </div>
</li>`;
    }

    // Partial updates
    // Точечно перерисовать одну категорию по id (после изменений)
    function updateCategory(id) {
        const cat = model.getCategories().find(c => c.id === id);
        const node = els.categoryList.querySelector(`.category[data-id="${id}"]`);
        if (!cat || !node) return renderCategoryList(model.getState());
        node.outerHTML = renderCategory(cat);
    }

    // Точечно перерисовать одну задачу по id (если узел существует)
    function updateTaskRow(id) {
        const task = model.getState().tasks.find(t => t.id === id);
        const node = els.categoryList.querySelector(`.task[data-id="${id}"]`);
        if (!node || !task) return;
        node.outerHTML = renderTask(task);
    }

    return { els, renderControls, renderCategoryList, updateCategory, updateTaskRow };
})();

// ---------------- controller.js ----------------
// Контроллер: связывает пользовательские действия с моделью и представлением
const controller = (() => {
    const { els } = view;

    // Точка входа: первичный рендер, биндинг обработчиков и подписка на storage
    function init() {
        view.renderControls(model.getState());
        view.renderCategoryList(model.getState());
        bindFormCreateCategory();
        bindFormAddTask();
        bindFormRemoveCategory();
        bindListHandlers();
        bindWipeAll();
        storage.subscribe((st) => {
            view.renderControls(st);
        });
    }

    // Обработчики формы создания категории: живая валидация + submit
    function bindFormCreateCategory() {
        const input = els.newCategory;
        const btn = els.btnCreateCategory;
        const err = document.getElementById('newCategoryError');
        input.addEventListener('input', () => {
            const names = new Set(model.getState().categories.map(c => c.name.toLowerCase()));
            const v = validators.validateCategoryName(input.value, names);
            err.textContent = v.ok ? '' : v.msg;
            btn.disabled = !v.ok;
        });
        document.getElementById('formCreateCategory').addEventListener('submit', (e) => {
            e.preventDefault();
            const res = model.addCategory(input.value);
            if (!res.ok) return; 
            input.value = '';
            btn.disabled = true;
            view.renderControls(model.getState());
            view.renderCategoryList(model.getState());
        });
    }

    // Обработчики формы добавления задачи: валидация поля + выбор категории
    function bindFormAddTask() {
        const title = els.newTask;
        const btn = els.btnCreateTask;
        const err = document.getElementById('newTaskError');
        title.addEventListener('input', () => {
            const v = validators.validateTaskTitle(title.value);
            err.textContent = v.ok ? '' : v.msg;
            btn.disabled = !v.ok || !els.selectCategory.value;
        });
        els.selectCategory.addEventListener('change', () => {
            const v = validators.validateTaskTitle(title.value);
            btn.disabled = !v.ok || !els.selectCategory.value;
        });
        document.getElementById('formAddTask').addEventListener('submit', (e) => {
            e.preventDefault();
            const catId = els.selectCategory.value;
            if (!catId) return;
            const res = model.addTask(catId, title.value);
            if (!res.ok) return;
            title.value = '';
            btn.disabled = true;
            view.updateCategory(catId);
        });
    }

    // Обработчики удаления категории: подтверждение + обновление UI
    function bindFormRemoveCategory() {
        document.getElementById('formRemoveCategory').addEventListener('submit', (e) => {
            e.preventDefault();
            const id = els.deleteCategory.value;
            if (!id) return;
            const cat = model.getState().categories.find(c => c.id === id);
            const count = model.getState().tasks.filter(t => t.categoryId === id).length;
            const msg = count ? `Удалить “${cat.name}” и ${count} задач${plural(count)}?` : `Удалить «${cat.name}»?`;
            ui.confirm(msg).then((ok) => {
                if (!ok) return;
                model.removeCategory(id);
                view.renderControls(model.getState());
                view.renderCategoryList(model.getState());
            });
        });
    }

    // Делегирование событий в списке: сворачивание, переименование, удаление, чекбоксы
    function bindListHandlers() {
        const list = document.getElementById('categoryList');
        list.addEventListener('click', (e) => {
            const target = e.target;
            const catNode = target.closest('.category');
            if (!catNode) return;
            const catId = catNode.getAttribute('data-id');
            if (target.matches('[data-action="toggle"]')) {
                const body = catNode.querySelector('.category__body');
                const btn = target;
                const willCollapse = !body.hasAttribute('hidden')
                body.toggleAttribute('hidden');
                btn.setAttribute('aria-expanded', body.hasAttribute('hidden') ? 'false' : 'true');
                model.setCollapsed(catId, willCollapse);
            }
            if (target.matches('[data-action="rename-cat"]')) {
                inlineRenameCategory(catId, catNode);
            }
            if (target.matches('[data-action="rename-task"]')) {
                const taskId = target.closest('.task').getAttribute('data-id');
                inlineRenameTask(taskId);
            }
            if (target.matches('[data-action="delete-task"]')) {
                const taskId = target.closest('.task').getAttribute('data-id');
                const task = model.getState().tasks.find(t => t.id === taskId);
                model.removeTask(taskId);
                view.updateCategory(task.categoryId);
            }
        });
        list.addEventListener('change', (e) => {
            const target = e.target;
            if (target.matches('.task__check')) {
                const taskId = target.closest('.task').getAttribute('data-id');
                const task = model.getState().tasks.find(t => t.id === taskId);
                model.toggleTask(taskId);
                view.updateCategory(task.categoryId);
            }
        });
    }

    // Инлайн-переименование категории: замена заголовка на input с валидацией
    function inlineRenameCategory(catId, catNode) {
        const titleEl = catNode.querySelector('[data-role="cat-title"]');
        const initial = titleEl.textContent;
        const input = document.createElement('input');
        input.className = 'input';
        input.value = initial;
        input.setAttribute('aria-label', 'Переименовать категорию');
        titleEl.replaceWith(input);
        input.focus();

        const names = new Set(model.getState().categories.filter(c => c.id !== catId).map(c => c.name.toLowerCase()));
        function finish(save) {
            if (save) {
                const res = model.renameCategory(catId, input.value);
                if (!res.ok) {
                    input.setCustomValidity(res.msg);
                    input.reportValidity();
                    input.focus();
                    return;
                }
            }
            view.updateCategory(catId);
        }
        input.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') finish(true);
            if (ev.key === 'Escape') finish(false);
        });
        input.addEventListener('blur', () => finish(true));
    }

    // Инлайн-переименование задачи: замена заголовка на input и сохранение
    function inlineRenameTask(taskId) {
        const row = document.querySelector(`.task[data-id="${taskId}"]`);
        const titleEl = row.querySelector('[data-role="task-title"]');
        const initial = titleEl.textContent;
        const input = document.createElement('input');
        input.className = 'input';
        input.value = initial;
        titleEl.replaceWith(input);
        input.focus();
        const task = model.getState().tasks.find(t => t.id === taskId);
        function finish(save) {
            if (save) {
                const res = model.renameTask(taskId, input.value);
                if (!res.ok) { input.setCustomValidity(res.msg); input.reportValidity(); input.focus(); return; }
            }
            view.updateCategory(task.categoryId);
        }
        input.addEventListener('keydown', (ev) => {
            if (ev.key === 'Enter') finish(true);
            if (ev.key === 'Escape') finish(false);
        });
        input.addEventListener('blur', () => finish(true));
    }

    // Кнопка "Сбросить всё": подтверждение, очистка хранилища и перезагрузка
    function bindWipeAll() {
        document.getElementById('wipeAll').addEventListener('click', async () => {
            const ok = await ui.confirm('Сбросить все данные?');
            if (!ok) return;
            const empty = storage.migrate(null);
            localStorage.setItem('todo.v1', JSON.stringify(empty));
            location.reload();
        });
    }

    // Русская форма слова «задача» для сообщений подтверждения
    function plural(n) {
        const mod10 = n % 10, mod100 = n % 100;
        if (mod10 === 1 && mod100 !== 11) return 'у';
        if (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) return 'и';
        return '';
    }

    return { init };
})();

// ---------------- UI helpers ----------------
// Небольшие вспомогательные функции интерфейса: модалка подтверждения и баннер
const ui = (() => {
    const modal = document.getElementById('confirmModal');
    const msgEl = document.getElementById('confirmMessage');
    const yes = document.getElementById('confirmYes');
    const no = document.getElementById('confirmNo');
    const banner = document.getElementById('errorBanner');

    // Показать модалку подтверждения и вернуть Promise<boolean>
    function confirm(message) {
        msgEl.textContent = message;
        modal.hidden = false;
        return new Promise((resolve) => {
            function done(val) {
                modal.hidden = true;
                yes.removeEventListener('click', onYes);
                no.removeEventListener('click', onNo);
                modal.removeEventListener('keydown', onKey);
                resolve(val);
            }
            function onYes() { done(true); }
            function onNo() { done(false); }
            function onKey(e) { if (e.key === 'Escape') done(false); }
            yes.addEventListener('click', onYes);
            no.addEventListener('click', onNo);
            modal.addEventListener('keydown', onKey);
            yes.focus();
        });
    }

    // Показать баннер ошибки на короткое время
    function showBanner(text) {
        banner.textContent = text;
        banner.hidden = false;
        setTimeout(() => { banner.hidden = true; }, 3000);
    }

    return { confirm, showBanner };
})();

// Boot
// Точка запуска приложения: ждём готовности DOM и инициализируем контроллер
document.addEventListener('DOMContentLoaded', () => {
    controller.init();
});


