// index.js
const express = require('express');
const session = require('express-session');
const bodyParser = require('body-parser');
const path = require('path');
const db = require('./db'); // Asegúrate de que este archivo tiene tu conexión MySQL
const bcrypt = require('bcryptjs');
const PDFDocument = require('pdfkit'); 

const app = express();
const PORT = process.env.PORT || 3000;

// Configuración de EJS
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

// Middleware
app.use(express.static(path.join(__dirname, 'public')));
app.use(bodyParser.urlencoded({ extended: true }));
app.use(bodyParser.json());

// Configuración de Sesiones
app.use(session({
    // Usa una variable de entorno para la seguridad
    secret: process.env.SESSION_SECRET || 'ClaveSuperSecretaParaSesiones', 
    resave: false,
    saveUninitialized: false, 
    cookie: { 
        maxAge: 1000 * 60 * 60 * 24, 
        secure: false 
    } 
}));

// Middleware para variables globales de EJS (Menú y Estado de Login)
app.use((req, res, next) => {
    res.locals.isLoggedIn = !!req.session.userId;
    res.locals.userName = req.session.userName || 'Invitado';
    res.locals.menuItems = [
        { name: 'Inicio', url: '/' },
        { name: 'Carrito', url: '/cart' },
        ...(res.locals.isLoggedIn ? [{ name: 'Historial', url: '/history' }] : []),
        { name: res.locals.isLoggedIn ? 'Cerrar Sesión' : 'Iniciar Sesión', url: res.locals.isLoggedIn ? '/logout' : '/login' }
    ];
    next();
});

// Middleware de autenticación
const requireLogin = (req, res, next) => {
    if (!req.session.userId) {
        // Redirige a login y guarda la URL original para volver después
        return res.redirect('/login?from=' + encodeURIComponent(req.originalUrl));
    }
    next();
};

// -----------------------------------------------------------------

// --- RUTAS DE LA APLICACIÓN ---

// 1. HOME - Mostrar todos los productos (20)
app.get('/', async (req, res) => {
    try {
        const [products] = await db.execute('SELECT id, nombre, marca, precio, imagen FROM products LIMIT 20');
        res.render('index', { 
            title: 'Tienda de Streetwear',
            products: products 
        });
    } catch (error) {
        console.error('Error al obtener productos:', error);
        res.status(500).send('Error del servidor al cargar productos.');
    }
});

// 2. LOGIN / REGISTRO
app.get('/login', (req, res) => {
    res.render('login', { 
        title: 'Iniciar Sesión / Registrarse',
        error: null, 
        message: null,
        query: req.query.from ? 'from=' + encodeURIComponent(req.query.from) : ''
    });
});

app.post('/register', async (req, res) => {
    const { name, email, password } = req.body;
    try {
        const hashedPassword = await bcrypt.hash(password, 10);
        await db.execute('INSERT INTO users (nombre, correo, password) VALUES (?, ?, ?)', [name, email, hashedPassword]);
        res.render('login', { 
            title: 'Iniciar Sesión',
            error: null, 
            message: 'Registro exitoso. ¡Inicia sesión!',
            query: '' 
        });
    } catch (error) {
        if (error.code === 'ER_DUP_ENTRY') {
            return res.render('login', { title: 'Iniciar Sesión / Registrarse', error: 'El correo ya está registrado.', message: null, query: '' });
        }
        console.error('Error de registro:', error);
        res.status(500).send('Fallo el registro.');
    }
});

app.post('/login', async (req, res) => {
    const { email, password } = req.body;
    try {
        const [users] = await db.execute('SELECT id, nombre, password FROM users WHERE correo = ?', [email]);
        const user = users[0];

        if (user && await bcrypt.compare(password, user.password)) {
            req.session.userId = user.id;
            req.session.userName = user.nombre;
            const redirectTo = req.query.from ? decodeURIComponent(req.query.from) : '/';
            res.redirect(redirectTo);
        } else {
            res.render('login', { title: 'Iniciar Sesión / Registrarse', error: 'Correo o contraseña incorrectos.', message: null, query: '' });
        }
    } catch (error) {
        console.error('Error de login:', error);
        res.status(500).send('Fallo el inicio de sesión.');
    }
});

app.get('/logout', (req, res) => {
    req.session.destroy(err => {
        if (err) {
            return res.redirect('/');
        }
        res.clearCookie('connect.sid');
        res.redirect('/login');
    });
});

// 3. RUTAS DEL CARRITO (Vista y API)
app.get('/cart', (req, res) => {
    res.render('cart', { title: 'Tu Carrito de Compras' });
});

// API: Obtener el contenido del carrito (real time)
app.get('/api/cart', async (req, res) => {
    const cart = req.session.cart || {};
    const productIds = Object.keys(cart);
    
    let fullCart = []; // Inicializamos el carrito como vacío

    // *** CORRECCIÓN DEFINITIVA Y ROBUSTA ***
    if (productIds.length > 0) {
        try {
            // 1. Crear una cadena de marcadores de posición (e.g., '?, ?')
            const placeholders = productIds.map(() => '?').join(', ');
            
            // 2. Ejecutar la consulta con los placeholders dinámicos
            const [dbProducts] = await db.execute(`
                SELECT id, nombre, precio, imagen FROM products WHERE id IN (${placeholders})
            `, productIds); // Pasamos el array de IDs directamente como parámetros

            // Mapeo de productos
            fullCart = dbProducts.map(product => {
                const itemPrice = parseFloat(product.precio); // Asegurar que es un número
                const quantity = cart[product.id].quantity;
                return {
                    id: product.id,
                    nombre: product.nombre,
                    precio: itemPrice, 
                    imagen: product.imagen,
                    cantidad: quantity, 
                    subtotal: itemPrice * quantity
                };
            });
        } catch (error) {
            console.error('Error al obtener productos del carrito:', error);
            // Devolver un error JSON si la BD falla
            return res.status(500).json({ error: 'Error del servidor al obtener productos' });
        }
    } else {
        console.log('Carrito vacío detectado. No se ejecuta consulta SQL.'); 
    }
    
    // Devolvemos el resultado (vacío o lleno)
    return res.json({ products: fullCart });
});

// API: Añadir/Modificar/Remover producto en la Sesión (real time)
app.post('/api/cart/update', (req, res) => {
    const { productId, quantity } = req.body;
    const qty = parseInt(quantity);

    if (!req.session.cart) {
        req.session.cart = {};
    }

    if (qty <= 0 || !productId) {
        // Remover el producto
        delete req.session.cart[productId];
    } else {
        // Lógica: si el producto ya existe en la sesión y la cantidad es 1 (viene de la vista principal), incrementa.
        if (qty === 1 && req.session.cart[productId]) {
            req.session.cart[productId].quantity += 1;
        } else if (qty === 1 && !req.session.cart[productId]) {
            // Si es la primera vez que se añade desde la vista principal
            req.session.cart[productId] = { quantity: 1 };
        } else {
            // Si viene de los inputs de cantidad de la vista del carrito, establece la cantidad
            req.session.cart[productId] = { quantity: qty };
        }
    }
    
    res.json({ success: true });
});

// 4. CHECKOUT - Realizar la compra (Requiere Login)
app.post('/checkout', requireLogin, async (req, res) => {
    const cart = req.session.cart || {};
    const productIds = Object.keys(cart);
    
    if (productIds.length === 0) {
        return res.redirect('/cart');
    }
    
    // Lógica del checkout (Mantiene la construcción dinámica de SQL para seguridad)
    const placeholders = productIds.map(() => '?').join(', ');
    
    const connection = await db.getConnection();
    await connection.beginTransaction();

    try {
        const [dbProducts] = await connection.execute(
            `SELECT id, nombre, precio, stock FROM products WHERE id IN (${placeholders})`, 
            productIds
        );

        let orderTotal = 0;
        const orderItemsData = [];
        
        for (const product of dbProducts) {
            const quantity = cart[product.id].quantity;
            
            if (product.stock < quantity) {
                await connection.rollback();
                return res.status(400).send(`Stock insuficiente para ${product.nombre}. Disponible: ${product.stock}`);
            }

            // Usar parseFloat para trabajar con números
            const itemPrice = parseFloat(product.precio);
            orderTotal += itemPrice * quantity;

            orderItemsData.push({
                product_id: product.id,
                cantidad: quantity,
                precio: itemPrice 
            });
        }

        const [orderResult] = await connection.execute(
            'INSERT INTO orders (user_id, total) VALUES (?, ?)', 
            [req.session.userId, orderTotal]
        );
        const orderId = orderResult.insertId;

        for (const item of orderItemsData) {
            await connection.execute(
                'INSERT INTO order_items (order_id, product_id, cantidad, precio) VALUES (?, ?, ?, ?)',
                [orderId, item.product_id, item.cantidad, item.precio]
            );
            
            await connection.execute(
                'UPDATE products SET stock = stock - ? WHERE id = ?',
                [item.cantidad, item.product_id]
            );
        }

        await connection.commit();
        delete req.session.cart; 
        
        res.redirect(`/receipt/${orderId}`); 

    } catch (error) {
        await connection.rollback();
        console.error('Error en el checkout:', error);
        res.status(500).send('Fallo la compra debido a un error del servidor.');
    } finally {
        connection.release();
    }
});

// 5. HISTORIAL DE COMPRAS (Requiere Login)
app.get('/history', requireLogin, async (req, res) => {
    try {
        const [orders] = await db.execute(
            `SELECT id, total, created_at FROM orders WHERE user_id = ? ORDER BY created_at DESC`,
            [req.session.userId]
        );

        if (orders.length === 0) {
            return res.render('history', { title: 'Historial de Compras', orders: [] });
        }

        const orderIds = orders.map(order => order.id);
        const placeholders = orderIds.map(() => '?').join(', ');

        const [items] = await db.execute(
            `
            SELECT 
                oi.order_id, oi.cantidad, oi.precio, p.nombre, p.imagen 
            FROM order_items oi
            JOIN products p ON oi.product_id = p.id
            WHERE oi.order_id IN (${placeholders})
            `,
            orderIds
        );

        const ordersWithItems = orders.map(order => {
            return {
                ...order,
                items: items.filter(item => item.order_id === order.id)
            };
        });
        
        res.render('history', { 
            title: 'Historial de Compras',
            orders: ordersWithItems 
        });

    } catch (error) {
        console.error('Error al obtener historial:', error);
        res.status(500).send('Error al cargar el historial de compras.');
    }
});

// 6. TICKET DE COMPRA (Vista HTML)
app.get('/receipt/:orderId', requireLogin, async (req, res) => {
    const { orderId } = req.params;
    const userId = req.session.userId;

    try {
        const [orders] = await db.execute(
            'SELECT * FROM orders WHERE id = ? AND user_id = ?', 
            [orderId, userId]
        );
        const order = orders[0];

        if (!order) {
            return res.status(404).send('Orden no encontrada o no pertenece al usuario.');
        }

        const [items] = await db.execute(
            `
            SELECT oi.cantidad, oi.precio, p.nombre, p.marca
            FROM order_items oi
            JOIN products p ON oi.product_id = p.id
            WHERE oi.order_id = ?
            `,
            [orderId]
        );

        res.render('receipt', {
            title: 'Ticket de Compra',
            order: order,
            items: items,
            userName: req.session.userName
        });

    } catch (error) {
        console.error('Error al generar ticket:', error);
        res.status(500).send('Error al cargar el ticket de compra.');
    }
});

// 7. GENERACIÓN DEL PDF
app.get('/receipt/:orderId/pdf', requireLogin, async (req, res) => {
    const { orderId } = req.params;
    const userId = req.session.userId;

    try {
        // Obtener la orden y items 
        const [orders] = await db.execute('SELECT * FROM orders WHERE id = ? AND user_id = ?', [orderId, userId]);
        const order = orders[0];

        if (!order) {
            return res.status(404).send('Orden no encontrada.');
        }

        const [items] = await db.execute(
            `
            SELECT oi.cantidad, oi.precio, p.nombre, p.marca
            FROM order_items oi
            JOIN products p ON oi.product_id = p.id
            WHERE oi.order_id = ?
            `,
            [orderId]
        );
        
        // --- Generación del PDF con PDFKit ---
        const doc = new PDFDocument({ margin: 50 });
        
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="ticket_compra_${orderId}.pdf"`);
        doc.pipe(res); 

        doc.fontSize(25).text('Ticket de Compra - Street Store', { align: 'center' });
        doc.moveDown();
        
        doc.fontSize(14).text(`Número de Orden: #${order.id}`);
        doc.text(`Cliente: ${req.session.userName}`);
        doc.text(`Fecha de Compra: ${new Date(order.created_at).toLocaleDateString('es-ES')}`);
        doc.moveDown();

        doc.fontSize(16).text('Detalle de Productos:', { underline: true });
        doc.moveDown(0.5);

        doc.fontSize(12);
        const startY = doc.y;
        doc.text('Producto', 50, startY, { width: 250, align: 'left' });
        doc.text('Cantidad', 320, startY, { width: 80, align: 'center' });
        doc.text('Precio Unitario', 400, startY, { width: 80, align: 'right' });
        doc.text('Subtotal', 490, startY, { width: 70, align: 'right' });
        doc.moveDown(0.5);
        doc.lineWidth(0.5).lineCap('butt').moveTo(50, doc.y).lineTo(560, doc.y).stroke();
        doc.moveDown(0.5);

        items.forEach(item => {
            const rowY = doc.y;
            // Usar parseFloat para asegurar el cálculo correcto en el PDF
            const itemPrice = parseFloat(item.precio); 
            const subtotal = item.cantidad * itemPrice;
            
            doc.text(`${item.nombre} (${item.marca})`, 50, rowY, { width: 250, align: 'left' });
            doc.text(`${item.cantidad}`, 320, rowY, { width: 80, align: 'center' });
            doc.text(`$${itemPrice.toFixed(2)}`, 400, rowY, { width: 80, align: 'right' });
            doc.text(`$${subtotal.toFixed(2)}`, 490, rowY, { width: 70, align: 'right' });
            doc.moveDown(1.5);
        });

        // Usar parseFloat para asegurar el total correcto en el PDF
        const finalTotal = parseFloat(order.total);
        doc.moveDown(1);
        doc.fontSize(18).text(`TOTAL: $${finalTotal.toFixed(2)}`, { align: 'right' });
        
        doc.end(); 

    } catch (error) {
        console.error('Error al generar PDF:', error);
        res.status(500).send('Error al generar el PDF del ticket.');
    }
});

// -----------------------------------------------------------------

// Iniciar el servidor
app.listen(PORT, () => {
    console.log(`Servidor Express corriendo en el puerto: ${PORT}`);
});