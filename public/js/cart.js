// public/js/cart.js

document.addEventListener('DOMContentLoaded', () => {
    // Función para obtener y renderizar el carrito
    const fetchAndRenderCart = async () => {
        const cartContainer = document.getElementById('cart-items-container');
        const totalElement = document.getElementById('cart-total');
        const checkoutBtn = document.getElementById('checkout-button');
        if (!cartContainer || !totalElement) return;

        try {
            const response = await fetch('/api/cart');
            const data = await response.json();
            
            // *** CORRECCIÓN CLAVE: Si data.products no existe, usa un array vacío [] ***
            const products = data.products || []; 

            cartContainer.innerHTML = ''; // Limpiar contenido
            let grandTotal = 0;

            // Ahora es seguro acceder a products.length
            if (products.length === 0) {
                cartContainer.innerHTML = '<p class="text-center mt-5">Tu carrito está vacío.</p>';
                totalElement.textContent = '$0.00';
                if (checkoutBtn) checkoutBtn.disabled = true;
                return;
            }

            products.forEach(product => {
                grandTotal += product.subtotal;

                const itemHtml = `
                    <div class="cart-item border-bottom py-3 d-flex align-items-center" data-id="${product.id}">
                        <img src="${product.imagen}" alt="${product.nombre}" style="width: 80px; height: 80px; object-fit: cover; margin-right: 20px;">
                        <div class="item-details flex-grow-1">
                            <h5>${product.nombre}</h5>
                            <p class="text-muted mb-1">Precio unitario: $${product.precio.toFixed(2)}</p>
                        </div>
                        <div class="item-controls d-flex align-items-center mx-4">
                            <input 
                                type="number" 
                                class="form-control quantity-input" 
                                value="${product.cantidad}" 
                                min="1" 
                                style="width: 70px;" 
                                data-product-id="${product.id}"
                            >
                        </div>
                        <div class="item-subtotal mx-4" style="width: 100px; text-align: right;">
                            <strong>$${product.subtotal.toFixed(2)}</strong>
                        </div>
                        <button class="btn btn-danger btn-sm remove-item" data-product-id="${product.id}">
                            &times;
                        </button>
                    </div>
                `;
                cartContainer.insertAdjacentHTML('beforeend', itemHtml);
            });

            totalElement.textContent = `$${grandTotal.toFixed(2)}`;
            if (checkoutBtn) checkoutBtn.disabled = false;
            
            // Re-adjuntar eventos después de renderizar
            attachEventListeners();

        } catch (error) {
            console.error('Error al obtener o renderizar el carrito:', error);
            cartContainer.innerHTML = '<p class="text-danger mt-5">Error al cargar el carrito. Intenta de nuevo.</p>';
            totalElement.textContent = '$0.00';
            if (checkoutBtn) checkoutBtn.disabled = true;
        }
    };

    // Función para actualizar el carrito mediante la API
    const updateCartItem = async (productId, quantity) => {
        try {
            const response = await fetch('/api/cart/update', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({ productId, quantity }),
            });
            
            const data = await response.json();
            if (data.success) {
                // Si estamos en la vista de carrito, la recargamos para ver el cambio
                if (document.getElementById('cart-items-container')) {
                    fetchAndRenderCart(); 
                }
            } else {
                alert('No se pudo actualizar el carrito.');
            }
        } catch (error) {
            console.error('Error al actualizar el carrito:', error);
            alert('Error de conexión al actualizar el carrito.');
        }
    };
    
    // Función para añadir productos desde la vista principal
    const handleAddProduct = (event) => {
        const button = event.target.closest('.add-to-cart-btn');
        if (!button) return; 

        const productId = button.getAttribute('data-product-id');
        
        // Enviamos 1 para que el servidor incremente o inicialice en 1.
        updateCartItem(productId, 1); 
        
        // Efecto visual rápido (opcional)
        button.textContent = '¡Añadido!';
        setTimeout(() => {
            button.textContent = 'Añadir al Carrito';
        }, 1000);
    };

    // Adjuntar eventos a los controles del carrito (cantidad y remover)
    const attachEventListeners = () => {
        const quantityInputs = document.querySelectorAll('.quantity-input');
        const removeButtons = document.querySelectorAll('.remove-item');

        quantityInputs.forEach(input => {
            input.onchange = (e) => {
                const productId = e.target.getAttribute('data-product-id');
                const newQuantity = parseInt(e.target.value);
                if (newQuantity < 1) {
                    e.target.value = 1; 
                    updateCartItem(productId, 0); 
                } else {
                    updateCartItem(productId, newQuantity);
                }
            };
        });

        removeButtons.forEach(button => {
            button.onclick = () => {
                const productId = button.getAttribute('data-product-id');
                updateCartItem(productId, 0); // Cantidad 0 para remover
            };
        });
    };

    // Inicialización del carrito en la página /cart
    if (document.getElementById('cart-items-container')) {
        fetchAndRenderCart();
    }
    
    // Inicialización de la lógica para añadir productos en la página principal /
    if (document.getElementById('product-list')) {
        document.getElementById('product-list').addEventListener('click', handleAddProduct);
    }
});