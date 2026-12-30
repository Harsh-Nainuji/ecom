import { LayoutDashboard, PackageSearch, Tag, ShoppingBag, Truck, Users, Coins, Image, Settings, ClipboardList, MessageSquare, FileText } from 'lucide-react';

export const navItems = [
  {
    label: 'Dashboard',
    href: '/',
    icon: LayoutDashboard,
  },
  {
    label: 'Buyers',
    href: '/buyers',
    icon: Users,
  },
  {
    label: 'Sellers',
    href: '/sellers',
    icon: ShoppingBag,
  },
  {
    label: 'Categories',
    href: '/categories',
    icon: Tag,
  },
  {
    label: 'Products',
    href: '/products',
    icon: PackageSearch,
  },
  {
    label: 'Orders',
    href: '/orders',
    icon: ClipboardList,
  },
  {
    label: 'Deliveries',
    href: '/deliveries',
    icon: Truck,
  },
  {
    label: 'Revenue',
    href: '/revenue',
    icon: Coins,
  },
  {
    label: 'Reviews',
    href: '/reviews',
    icon: MessageSquare,
  },
  {
    label: 'Banners',
    href: '/banners',
    icon: Image,
  },
  {
    label: 'Terms',
    href: '/terms',
    icon: FileText,
  },
  {
    label: 'Settings',
    href: '/settings',
    icon: Settings,
  },
];
