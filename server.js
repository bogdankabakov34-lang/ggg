const express = require('express');
const session = require('express-session');
const sqlite3 = require('sqlite3').verbose();
const bcrypt = require('bcrypt');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(express.static('public'));
app.use(session({
    secret: 'your_secret_key_change_this_to_random_string_kablan',
    resave: false,
    saveUninitialized: false,
    cookie: { maxAge: 1000 * 60 * 60 * 24 }
}));

const db = new sqlite3.Database('./database.sqlite');

db.serialize(() => {
    // Пользователи (добавим поле bio для профиля)
    db.run(`CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT UNIQUE NOT NULL,
        fullname TEXT NOT NULL,
        email TEXT UNIQUE NOT NULL,
        password TEXT NOT NULL,
        avatar TEXT DEFAULT '/default-avatar.png',
        bio TEXT DEFAULT '',
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS likes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        post_id INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, post_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        post_id INTEGER NOT NULL,
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (post_id) REFERENCES posts(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS follows (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        follower_id INTEGER NOT NULL,
        followee_id INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(follower_id, followee_id),
        FOREIGN KEY (follower_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (followee_id) REFERENCES users(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS communities (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE NOT NULL,
        description TEXT,
        avatar TEXT DEFAULT '/default-community.png',
        creator_id INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (creator_id) REFERENCES users(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS community_members (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        community_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        role TEXT DEFAULT 'member',
        joined_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(community_id, user_id),
        FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS community_posts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        community_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        content TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (community_id) REFERENCES communities(id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS community_post_likes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        post_id INTEGER NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(user_id, post_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE
    )`);

    db.run(`CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        from_user_id INTEGER NOT NULL,
        to_user_id INTEGER NOT NULL,
        content TEXT NOT NULL,
        is_read BOOLEAN DEFAULT 0,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (from_user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (to_user_id) REFERENCES users(id) ON DELETE CASCADE
    )`);
});

// ========== API ==========
// Регистрация, логин, logout, me, posts, likes, comments, follows, profile - без изменений, но с учётом редактирования профиля
app.post('/api/register', async (req, res) => {
    const { username, fullname, email, password } = req.body;
    if (!username || !fullname || !email || !password) return res.status(400).json({ error: 'Все поля обязательны' });
    try {
        const hashed = await bcrypt.hash(password, 10);
        db.run('INSERT INTO users (username, fullname, email, password) VALUES (?, ?, ?, ?)',
            [username, fullname, email, hashed], function(err) {
                if (err) return res.status(400).json({ error: err.message.includes('UNIQUE') ? 'Логин или email занят' : err.message });
                res.json({ id: this.lastID, message: 'OK' });
            });
    } catch(e) { res.status(500).json({ error: e.message }); }
});

app.post('/api/login', (req, res) => {
    const { login, password } = req.body;
    db.get('SELECT * FROM users WHERE username = ? OR email = ?', [login, login], async (err, user) => {
        if (err || !user) return res.status(401).json({ error: 'Неверные данные' });
        const ok = await bcrypt.compare(password, user.password);
        if (!ok) return res.status(401).json({ error: 'Неверные данные' });
        req.session.userId = user.id;
        req.session.username = user.username;
        res.json({ id: user.id, username: user.username, fullname: user.fullname, avatar: user.avatar });
    });
});

app.post('/api/logout', (req, res) => {
    req.session.destroy();
    res.json({ message: 'ok' });
});

app.get('/api/me', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    db.get('SELECT id, username, fullname, email, avatar, bio FROM users WHERE id = ?', [req.session.userId], (err, user) => {
        if (err || !user) return res.status(401).json({ error: 'Not found' });
        res.json(user);
    });
});

// Редактирование профиля (полное имя, аватар (base64), bio)
app.post('/api/profile/edit', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const { fullname, avatar, bio } = req.body;
    const updates = [];
    const values = [];
    if (fullname !== undefined) { updates.push('fullname = ?'); values.push(fullname); }
    if (avatar !== undefined) { updates.push('avatar = ?'); values.push(avatar); }
    if (bio !== undefined) { updates.push('bio = ?'); values.push(bio); }
    if (updates.length === 0) return res.status(400).json({ error: 'Нет данных для обновления' });
    values.push(req.session.userId);
    db.run(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`, values, function(err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ message: 'Профиль обновлён' });
    });
});

// Лента постов (с комментариями)
app.get('/api/posts', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const userId = req.session.userId;
    db.all(`
        SELECT p.*, u.username, u.fullname, u.avatar,
            (SELECT COUNT(*) FROM likes WHERE post_id = p.id) as likes_count,
            (SELECT COUNT(*) FROM comments WHERE post_id = p.id) as comments_count,
            EXISTS(SELECT 1 FROM likes WHERE post_id = p.id AND user_id = ?) as liked_by_me
        FROM posts p
        JOIN users u ON p.user_id = u.id
        ORDER BY p.created_at DESC
    `, [userId], (err, posts) => {
        if (err) return res.status(500).json({ error: err.message });
        const promises = posts.map(post => {
            return new Promise(resolve => {
                db.all(`SELECT c.*, u.username, u.avatar, u.fullname
                        FROM comments c
                        JOIN users u ON c.user_id = u.id
                        WHERE c.post_id = ?
                        ORDER BY c.created_at DESC LIMIT 5`, [post.id], (err, comments) => {
                    post.comments = comments || [];
                    resolve();
                });
            });
        });
        Promise.all(promises).then(() => res.json(posts));
    });
});

app.post('/api/posts', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const { content } = req.body;
    if (!content || !content.trim()) return res.status(400).json({ error: 'Пустой пост' });
    db.run('INSERT INTO posts (user_id, content) VALUES (?, ?)', [req.session.userId, content.trim()], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ id: this.lastID });
    });
});

app.post('/api/posts/:id/like', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const postId = req.params.id;
    db.get('SELECT id FROM likes WHERE user_id = ? AND post_id = ?', [req.session.userId, postId], (err, row) => {
        if (row) {
            db.run('DELETE FROM likes WHERE user_id = ? AND post_id = ?', [req.session.userId, postId], err => {
                res.json({ liked: false });
            });
        } else {
            db.run('INSERT INTO likes (user_id, post_id) VALUES (?, ?)', [req.session.userId, postId], err => {
                res.json({ liked: true });
            });
        }
    });
});

app.post('/api/posts/:id/comment', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const postId = req.params.id;
    const { content } = req.body;
    if (!content || !content.trim()) return res.status(400).json({ error: 'Пустой комментарий' });
    db.run('INSERT INTO comments (user_id, post_id, content) VALUES (?, ?, ?)', [req.session.userId, postId, content.trim()], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        db.get(`SELECT c.*, u.username, u.avatar, u.fullname
                FROM comments c JOIN users u ON c.user_id = u.id WHERE c.id = ?`, [this.lastID], (err, comment) => {
            res.json(comment || { id: this.lastID });
        });
    });
});

// Поиск пользователей
app.get('/api/users/search', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const q = req.query.q || '';
    db.all(`SELECT id, username, fullname, avatar FROM users
            WHERE id != ? AND (username LIKE ? OR fullname LIKE ?) LIMIT 20`,
        [req.session.userId, `%${q}%`, `%${q}%`], (err, users) => {
            if (err) return res.status(500).json({ error: err.message });
            const promises = users.map(u => {
                return new Promise(resolve => {
                    db.get('SELECT id FROM follows WHERE follower_id = ? AND followee_id = ?', [req.session.userId, u.id], (err, row) => {
                        u.is_following = !!row;
                        resolve();
                    });
                });
            });
            Promise.all(promises).then(() => res.json(users));
        });
});

app.post('/api/users/:id/follow', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const followee = req.params.id;
    if (followee == req.session.userId) return res.status(400).json({ error: 'Нельзя на себя' });
    db.get('SELECT id FROM follows WHERE follower_id = ? AND followee_id = ?', [req.session.userId, followee], (err, row) => {
        if (row) {
            db.run('DELETE FROM follows WHERE follower_id = ? AND followee_id = ?', [req.session.userId, followee], err => {
                res.json({ following: false });
            });
        } else {
            db.run('INSERT INTO follows (follower_id, followee_id) VALUES (?, ?)', [req.session.userId, followee], err => {
                res.json({ following: true });
            });
        }
    });
});

app.get('/api/profile/:id', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const id = req.params.id;
    db.get('SELECT id, username, fullname, avatar, bio, created_at FROM users WHERE id = ?', [id], (err, user) => {
        if (err || !user) return res.status(404).json({ error: 'Not found' });
        db.get('SELECT COUNT(*) as cnt FROM follows WHERE followee_id = ?', [id], (err, fol) => {
            db.get('SELECT COUNT(*) as cnt FROM follows WHERE follower_id = ?', [id], (err, foll) => {
                db.get('SELECT COUNT(*) as cnt FROM posts WHERE user_id = ?', [id], (err, postsCnt) => {
                    res.json({
                        ...user,
                        followers: fol ? fol.cnt : 0,
                        following: foll ? foll.cnt : 0,
                        posts_count: postsCnt ? postsCnt.cnt : 0
                    });
                });
            });
        });
    });
});

// Топ-10 постов за последние 7 дней по лайкам
app.get('/api/trending', (req, res) => {
    const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    db.all(`
        SELECT p.*, u.username, u.fullname, u.avatar,
            (SELECT COUNT(*) FROM likes WHERE post_id = p.id) as likes_count
        FROM posts p
        JOIN users u ON p.user_id = u.id
        WHERE p.created_at >= ?
        ORDER BY likes_count DESC
        LIMIT 10
    `, [weekAgo], (err, posts) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(posts);
    });
});

// ========== СООБЩЕСТВА ==========
app.post('/api/communities', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const { name, description } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: 'Название обязательно' });
    db.run('INSERT INTO communities (name, description, creator_id) VALUES (?, ?, ?)', [name.trim(), description || '', req.session.userId], function(err) {
        if (err) return res.status(400).json({ error: err.message.includes('UNIQUE') ? 'Такое имя уже есть' : err.message });
        const commId = this.lastID;
        db.run('INSERT INTO community_members (community_id, user_id, role) VALUES (?, ?, ?)', [commId, req.session.userId, 'admin'], err => {
            res.json({ id: commId, message: 'Создано' });
        });
    });
});

app.get('/api/communities', (req, res) => {
    const search = req.query.q || '';
    db.all(`SELECT c.*, (SELECT COUNT(*) FROM community_members WHERE community_id = c.id) as members_count
            FROM communities c WHERE c.name LIKE ? OR c.description LIKE ? ORDER BY c.created_at DESC`,
        [`%${search}%`, `%${search}%`], (err, communities) => {
            if (err) return res.status(500).json({ error: err.message });
            if (!req.session.userId) return res.json(communities.map(c => ({ ...c, is_member: false })));
            const promises = communities.map(c => {
                return new Promise(resolve => {
                    db.get('SELECT id FROM community_members WHERE community_id = ? AND user_id = ?', [c.id, req.session.userId], (err, row) => {
                        c.is_member = !!row;
                        resolve();
                    });
                });
            });
            Promise.all(promises).then(() => res.json(communities));
        });
});

app.get('/api/communities/:id', (req, res) => {
    const commId = req.params.id;
    db.get('SELECT * FROM communities WHERE id = ?', [commId], (err, community) => {
        if (err || !community) return res.status(404).json({ error: 'Не найдено' });
        db.all(`
            SELECT cp.*, u.username, u.fullname, u.avatar,
                (SELECT COUNT(*) FROM community_post_likes WHERE post_id = cp.id) as likes_count,
                EXISTS(SELECT 1 FROM community_post_likes WHERE post_id = cp.id AND user_id = ?) as liked_by_me,
                (SELECT COUNT(*) FROM comments WHERE post_id = NULL) as comments_count -- временно 0
            FROM community_posts cp
            JOIN users u ON cp.user_id = u.id
            WHERE cp.community_id = ?
            ORDER BY cp.created_at DESC
        `, [req.session.userId || 0, commId], (err, posts) => {
            res.json({ community, posts });
        });
    });
});

app.post('/api/communities/:id/join', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const commId = req.params.id;
    db.run('INSERT OR IGNORE INTO community_members (community_id, user_id, role) VALUES (?, ?, ?)', [commId, req.session.userId, 'member'], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        res.json({ joined: true });
    });
});

app.delete('/api/communities/:id/join', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const commId = req.params.id;
    db.run('DELETE FROM community_members WHERE community_id = ? AND user_id = ?', [commId, req.session.userId], function(err) {
        res.json({ left: true });
    });
});

app.post('/api/communities/:id/posts', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const commId = req.params.id;
    const { content } = req.body;
    if (!content || !content.trim()) return res.status(400).json({ error: 'Пустой пост' });
    db.get('SELECT id FROM community_members WHERE community_id = ? AND user_id = ?', [commId, req.session.userId], (err, member) => {
        if (!member) return res.status(403).json({ error: 'Вы не участник' });
        db.run('INSERT INTO community_posts (community_id, user_id, content) VALUES (?, ?, ?)', [commId, req.session.userId, content.trim()], function(err) {
            if (err) return res.status(500).json({ error: err.message });
            res.json({ id: this.lastID });
        });
    });
});

app.post('/api/community-posts/:id/like', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const postId = req.params.id;
    db.get('SELECT id FROM community_post_likes WHERE user_id = ? AND post_id = ?', [req.session.userId, postId], (err, row) => {
        if (row) {
            db.run('DELETE FROM community_post_likes WHERE user_id = ? AND post_id = ?', [req.session.userId, postId], err => {
                res.json({ liked: false });
            });
        } else {
            db.run('INSERT INTO community_post_likes (user_id, post_id) VALUES (?, ?)', [req.session.userId, postId], err => {
                res.json({ liked: true });
            });
        }
    });
});

// Добавим комментарии к постам сообществ (создадим таблицу community_comments, чтобы не путать)
db.run(`CREATE TABLE IF NOT EXISTS community_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    post_id INTEGER NOT NULL,
    content TEXT NOT NULL,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (post_id) REFERENCES community_posts(id) ON DELETE CASCADE
)`);

app.post('/api/community-posts/:id/comment', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const postId = req.params.id;
    const { content } = req.body;
    if (!content || !content.trim()) return res.status(400).json({ error: 'Пустой комментарий' });
    db.run('INSERT INTO community_comments (user_id, post_id, content) VALUES (?, ?, ?)', [req.session.userId, postId, content.trim()], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        db.get(`SELECT cc.*, u.username, u.avatar, u.fullname
                FROM community_comments cc JOIN users u ON cc.user_id = u.id WHERE cc.id = ?`, [this.lastID], (err, comment) => {
            res.json(comment || { id: this.lastID });
        });
    });
});

// Получить комментарии для поста сообщества
app.get('/api/community-posts/:id/comments', (req, res) => {
    const postId = req.params.id;
    db.all(`SELECT cc.*, u.username, u.avatar, u.fullname
            FROM community_comments cc JOIN users u ON cc.user_id = u.id
            WHERE cc.post_id = ? ORDER BY cc.created_at ASC`, [postId], (err, comments) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(comments);
    });
});

// ========== ЛИЧНЫЕ СООБЩЕНИЯ ==========
app.post('/api/messages', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const { to_user_id, content } = req.body;
    if (!to_user_id || !content || !content.trim()) return res.status(400).json({ error: 'Неверные данные' });
    db.run('INSERT INTO messages (from_user_id, to_user_id, content) VALUES (?, ?, ?)', [req.session.userId, to_user_id, content.trim()], function(err) {
        if (err) return res.status(500).json({ error: err.message });
        db.get(`SELECT m.*, u.username, u.fullname, u.avatar
                FROM messages m JOIN users u ON m.from_user_id = u.id
                WHERE m.id = ?`, [this.lastID], (err, msg) => {
            res.json(msg || { id: this.lastID });
        });
    });
});

app.get('/api/messages/dialogs', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const uid = req.session.userId;
    db.all(`
        SELECT DISTINCT u.id, u.username, u.fullname, u.avatar,
            (SELECT content FROM messages WHERE (from_user_id = ? AND to_user_id = u.id) OR (from_user_id = u.id AND to_user_id = ?)
             ORDER BY created_at DESC LIMIT 1) as last_message,
            (SELECT created_at FROM messages WHERE (from_user_id = ? AND to_user_id = u.id) OR (from_user_id = u.id AND to_user_id = ?)
             ORDER BY created_at DESC LIMIT 1) as last_message_time,
            (SELECT COUNT(*) FROM messages WHERE to_user_id = ? AND from_user_id = u.id AND is_read = 0) as unread
        FROM messages m
        JOIN users u ON (m.from_user_id = ? AND m.to_user_id = u.id) OR (m.to_user_id = ? AND m.from_user_id = u.id)
        WHERE m.from_user_id = ? OR m.to_user_id = ?
        ORDER BY last_message_time DESC
    `, [uid, uid, uid, uid, uid, uid, uid, uid, uid], (err, dialogs) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(dialogs);
    });
});

app.get('/api/messages/:userId', (req, res) => {
    if (!req.session.userId) return res.status(401).json({ error: 'Unauthorized' });
    const other = req.params.userId;
    const me = req.session.userId;
    db.run('UPDATE messages SET is_read = 1 WHERE from_user_id = ? AND to_user_id = ?', [other, me]);
    db.all(`
        SELECT m.*, u_from.username as from_username, u_from.fullname as from_fullname, u_from.avatar as from_avatar,
               u_to.username as to_username
        FROM messages m
        JOIN users u_from ON m.from_user_id = u_from.id
        JOIN users u_to ON m.to_user_id = u_to.id
        WHERE (m.from_user_id = ? AND m.to_user_id = ?) OR (m.from_user_id = ? AND m.to_user_id = ?)
        ORDER BY m.created_at ASC
    `, [me, other, other, me], (err, messages) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(messages);
    });
});

// Получить список сообществ для быстрой панели (последние 5)
app.get('/api/quick/communities', (req, res) => {
    db.all(`SELECT id, name, avatar FROM communities ORDER BY created_at DESC LIMIT 5`, (err, communities) => {
        if (err) return res.status(500).json({ error: err.message });
        res.json(communities);
    });
});

app.listen(PORT, '0.0.0.0', () => {
    console.log(`Сервер KABLAN запущен на порту ${PORT}`);
});