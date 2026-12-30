import { PropsWithChildren, createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { CartItemWithProduct } from '../lib/types';
import { fetchCart, removeCartItem, updateCartItem } from '../lib/api/buyer';
import { useAuth } from './AuthContext';

interface CartContextValue {
  items: CartItemWithProduct[];
  loading: boolean;
  refresh: () => Promise<void>;
  setQuantity: (variantId: string, quantity: number) => Promise<void>;
  addToCart: (variantId: string, quantity?: number, productId?: string) => Promise<void>;
  remove: (variantId: string) => Promise<void>;
}

const CartContext = createContext<CartContextValue | undefined>(undefined);

export function CartProvider({ children }: PropsWithChildren) {
  const { session } = useAuth();
  const [items, setItems] = useState<CartItemWithProduct[]>([]);
  const [loading, setLoading] = useState(false);
  const itemsRef = useRef<CartItemWithProduct[]>([]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const refresh = useCallback(async () => {
    if (!session?.user) {
      setItems([]);
      return;
    }
    setLoading(true);
    try {
      const data = await fetchCart(session.user.id);
      setItems(data ?? []);
    } catch (error) {
      console.warn('Failed to load cart', error);
    } finally {
      setLoading(false);
    }
  }, [session?.user]);

  const setQuantity = useCallback(async (variantId: string, quantity: number) => {
    if (!session?.user) throw new Error('Please sign in to update your cart');
    const prevSnapshot = itemsRef.current;
    setItems((prev) =>
      prev.map((item) => (item.variant_id === variantId ? { ...item, quantity } : item))
    );
    try {
      await updateCartItem(session.user.id, variantId, quantity);
    } catch (error) {
      setItems(prevSnapshot);
      await refresh();
      throw error;
    }
  }, [session?.user, refresh]);

  const addToCart = useCallback(async (variantId: string, quantity: number = 1, productId?: string) => {
    if (!session?.user) throw new Error('Please sign in to add items to your cart');
    const prevSnapshot = itemsRef.current;
    // Match strictly by variant_id (never merge distinct sizes/colors of same product!)
    const existing = prevSnapshot.find((item) => item.variant_id === variantId);
    const newQty = (existing?.quantity ?? 0) + quantity;
    if (existing) {
      setItems((prev) =>
        prev.map((item) => (item.variant_id === variantId ? { ...item, quantity: newQty } : item))
      );
    }
    try {
      await updateCartItem(session.user.id, variantId, newQty, productId);
      const updated = await fetchCart(session.user.id);
      setItems(updated ?? []);
    } catch (error) {
      setItems(prevSnapshot);
      await refresh();
      throw error;
    }
  }, [session?.user, refresh]);

  const remove = useCallback(async (variantId: string) => {
    if (!session?.user) throw new Error('Please sign in to update your cart');
    const prevSnapshot = itemsRef.current;
    setItems((prev) => prev.filter((item) => item.variant_id !== variantId));
    try {
      await removeCartItem(session.user.id, variantId);
    } catch (error) {
      setItems(prevSnapshot);
      await refresh();
      throw error;
    }
  }, [session?.user, refresh]);

  useEffect(() => {
    refresh();
  }, [refresh, session?.user?.id]);

  return (
    <CartContext.Provider value={{ items, loading, refresh, setQuantity, addToCart, remove }}>
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const context = useContext(CartContext);
  if (!context) {
    throw new Error('useCart must be used within CartProvider');
  }
  return context;
}
