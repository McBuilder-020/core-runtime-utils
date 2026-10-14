import React, { useState } from 'react';
import { useLanguage } from '../contexts/LanguageContext';
import {
    Search,
    ShoppingCart,
    ArrowLeft,
    Share2,
    Bookmark,
    Gift,
    ChevronLeft,
    ChevronRight,
    X,
    ShoppingBag
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';

interface StoreItem {
    id: string;
    name: string;
    category: string;
    price: number;
    image: string;
    description: string;
    longDescription?: string;
    isFree?: boolean;
    discount?: number;
    gallery: string[];
    developer?: string;
    publisher?: string;
    releaseDate?: string;
}

const mockStoreItems: StoreItem[] = [
    {
        id: '1',
        name: 'Origins Reborn',
        category: 'Game Mods',
        price: 0,
        isFree: true,
        image: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=500&auto=format&fit=crop&q=60',
        description: 'Choose your origin and gain unique powers, advantages, and disabilities.',
        longDescription: 'Origins Reborn is the definitive edition of the popular RPG mod. Experience unique abilities, racial traits, custom quests, and tailored skill trees crafted directly for multiplayer environments.',
        gallery: [
            'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&auto=format&fit=crop&q=80',
            'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=1200&auto=format&fit=crop&q=80',
            'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=1200&auto=format&fit=crop&q=80'
        ],
        developer: 'PaceDev Studios',
        publisher: 'Ethernal Ecosystem',
        releaseDate: '12/10/24'
    },
    {
        id: '2',
        name: 'Iris Shaders Pro',
        category: 'Graphics',
        price: 4.99,
        discount: 20,
        image: 'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=500&auto=format&fit=crop&q=60',
        description: 'High-performance shaders pack with dynamic lighting and raytracing effects.',
        longDescription: 'Transform your blocky world into a photorealistic masterpiece. Features screen-space ray tracing, volumetric fog, dynamic subsurface scattering, and smooth real-time shadows.',
        gallery: [
            'https://images.unsplash.com/photo-1550745165-9bc0b252726f?w=1200&auto=format&fit=crop&q=80',
            'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&auto=format&fit=crop&q=80'
        ],
        developer: 'Iris Core Labs',
        publisher: 'Ethernal Network',
        releaseDate: '01/15/25'
    },
    {
        id: '3',
        name: 'Cyberpunk GUI Pack',
        category: 'UI / UX',
        price: 2.50,
        image: 'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=500&auto=format&fit=crop&q=60',
        description: 'Futuristic HUD and modern UI revamp with animated glowing frames.',
        longDescription: 'Upgrade every single interface with animated neon accents, modernized hotbars, holographic crafting tables, and customizable inventory backgrounds.',
        gallery: [
            'https://images.unsplash.com/photo-1542751371-adc38448a05e?w=1200&auto=format&fit=crop&q=80'
        ],
        developer: 'SynthDesign',
        publisher: 'Ethernal Store',
        releaseDate: '02/01/25'
    }
];

const Store: React.FC = () => {
    const { t } = useLanguage();
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedMod, setSelectedMod] = useState<StoreItem | null>(null);
    const [storeItems] = useState<StoreItem[]>(mockStoreItems);
    const [cart, setCart] = useState<StoreItem[]>([]);
    const [showCart, setShowCart] = useState(false);
    const [activeGalleryIndex, setActiveGalleryIndex] = useState(0);

    const addToCart = (item: StoreItem) => {
        if (!cart.some(c => c.id === item.id)) {
            setCart([...cart, item]);
        }
        setShowCart(true);
    };

    const removeFromCart = (itemId: string) => {
        setCart(cart.filter(item => item.id !== itemId));
    };

    const totalPrice = cart.reduce((acc, item) => acc + item.price, 0);

    return (
        <div className="store-container bg-[#0e0e10] min-h-full flex flex-col scrollbar-none relative overflow-hidden font-sans text-white">
            <AnimatePresence mode="wait">
                {!selectedMod ? (
                    <motion.div
                        key="grid"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="flex flex-col gap-6 pb-10 px-6 overflow-y-auto"
                    >
                        {/* Store Navigation Header */}
                        <div className="flex items-center justify-between py-4 border-b border-white/10 sticky top-0 bg-[#0e0e10]/95 backdrop-blur-md z-30">
                            <div className="flex items-center gap-6">
                                <h2 className="text-white text-base font-bold uppercase tracking-tight">{t('store.title') || 'Store'}</h2>
                                <div className="flex items-center gap-4">
                                    {['Discover', 'Browse', 'News'].map(tab => (
                                        <button key={tab} className="text-[#8b91a0] hover:text-white text-xs font-medium transition-colors uppercase cursor-pointer">{tab}</button>
                                    ))}
                                </div>
                            </div>
                            <div className="flex items-center gap-3">
                                <div className="relative group">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#8b91a0]" />
                                    <input
                                        type="text"
                                        placeholder="Buscar en Store..."
                                        value={searchQuery}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        className="pl-9 pr-4 py-1.5 bg-[#1a1a1d] text-xs w-52 rounded-lg border border-white/10 outline-none text-white focus:border-[#3e90ff] transition-all placeholder-[#8b91a0]"
                                    />
                                </div>
                                <button onClick={() => setShowCart(true)} className="p-2 bg-[#1a1a1d] hover:bg-[#222225] border border-white/10 rounded-lg relative group transition-all cursor-pointer">
                                    <ShoppingCart className="w-4 h-4 text-[#8b91a0] group-hover:text-white" />
                                    {cart.length > 0 && <span className="absolute -top-1 -right-1 w-4 h-4 bg-[#3e90ff] text-[10px] font-bold flex items-center justify-center rounded-full text-white">{cart.length}</span>}
                                </button>
                            </div>
                        </div>

                        {/* Store Items Grid */}
                        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-4">
                            {storeItems.filter(item =>
                                item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
                                item.description.toLowerCase().includes(searchQuery.toLowerCase())
                            ).map((item) => (
                                <div
                                    key={item.id}
                                    onClick={() => { setSelectedMod(item); setActiveGalleryIndex(0); }}
                                    className="flex flex-col gap-2 group cursor-pointer bg-[#131315] border border-white/10 hover:border-white/20 p-2.5 rounded-lg transition-all"
                                >
                                    <div className="aspect-[3/4] rounded-lg overflow-hidden bg-[#1a1a1d] relative border border-white/5 group-hover:border-white/10 transition-all">
                                        <img src={item.image} className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105" alt={item.name} />
                                        <div className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/40 to-transparent" />
                                    </div>
                                    <div className="px-0.5">
                                        <h4 className="text-white text-xs font-bold truncate leading-tight uppercase tracking-tight">{item.name}</h4>
                                        <div className="flex items-center gap-1.5 mt-1">
                                            {item.discount && <span className="bg-[#3e90ff] text-white text-[9px] font-bold px-1.5 py-0.5 rounded-lg">-{item.discount}%</span>}
                                            <span className="text-[#8b91a0] text-xs uppercase font-medium">{item.isFree ? 'Free' : `$${item.price}`}</span>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </motion.div>
                ) : (
                    /* Detail View */
                    <motion.div
                        key="detail"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="flex-1 flex flex-col h-full overflow-y-auto scrollbar-none pb-12 px-8"
                    >
                        {/* Header Tabs */}
                        <div className="sticky top-0 z-50 bg-[#0e0e10]/95 backdrop-blur-md flex flex-col pt-4">
                            <div className="flex items-center justify-between pb-4 border-b border-white/10">
                                <div className="flex items-center gap-4">
                                    <button className="text-[#8b91a0] hover:text-white p-2 rounded-lg bg-[#1a1a1d] border border-white/10 transition-colors cursor-pointer" title="Volver a Store" onClick={() => setSelectedMod(null)}>
                                        <ArrowLeft size={16} />
                                    </button>
                                    <h1 className="text-xl font-bold text-white tracking-tight">{selectedMod.name}</h1>
                                </div>
                                <div className="flex items-center gap-2">
                                    <button className="text-[#8b91a0] hover:text-white p-2 rounded-lg bg-[#1a1a1d] border border-white/10 transition-colors cursor-pointer"><Share2 size={16} /></button>
                                </div>
                            </div>
                        </div>

                        {/* Core Content */}
                        <div className="mt-6 flex flex-col lg:flex-row items-start gap-6">
                            {/* Left Column: Gallery & Description */}
                            <div className="flex-1 flex flex-col gap-4">
                                <div className="relative aspect-[16/9] w-full rounded-lg overflow-hidden bg-[#131315] border border-white/10 group">
                                    <img
                                        src={selectedMod.gallery[activeGalleryIndex]}
                                        className="w-full h-full object-cover"
                                        alt={selectedMod.name}
                                    />
                                    <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 flex justify-between opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                                        <button onClick={(e) => { e.stopPropagation(); setActiveGalleryIndex(prev => prev === 0 ? selectedMod.gallery.length - 1 : prev - 1); }} className="w-8 h-8 rounded-lg bg-[#131315]/80 hover:bg-[#131315] text-white flex items-center justify-center backdrop-blur-md border border-white/10 transition-all pointer-events-auto cursor-pointer"><ChevronLeft size={16} /></button>
                                        <button onClick={(e) => { e.stopPropagation(); setActiveGalleryIndex(prev => prev === selectedMod.gallery.length - 1 ? 0 : prev + 1); }} className="w-8 h-8 rounded-lg bg-[#131315]/80 hover:bg-[#131315] text-white flex items-center justify-center backdrop-blur-md border border-white/10 transition-all pointer-events-auto cursor-pointer"><ChevronRight size={16} /></button>
                                    </div>
                                </div>

                                {/* Thumbnails */}
                                <div className="flex gap-2 overflow-x-auto pb-2 scrollbar-none w-full">
                                    {selectedMod.gallery.map((img, idx) => (
                                        <button
                                            key={idx}
                                            onClick={() => setActiveGalleryIndex(idx)}
                                            className={`w-20 aspect-video rounded-lg overflow-hidden border transition-all cursor-pointer ${activeGalleryIndex === idx ? 'border-[#3e90ff] ring-1 ring-[#3e90ff]' : 'border-white/10 opacity-50 hover:opacity-100'}`}
                                        >
                                            <img src={img} className="w-full h-full object-cover" alt="thumbnail" />
                                        </button>
                                    ))}
                                </div>

                                {/* Description */}
                                <div className="bg-[#131315] border border-white/10 p-4 rounded-lg">
                                    <p className="text-[#8b91a0] text-xs leading-relaxed font-normal">
                                        {selectedMod.longDescription || selectedMod.description}
                                    </p>
                                </div>
                            </div>

                            {/* Right Column: Purchase Sidebar */}
                            <div className="w-full lg:w-72 flex-shrink-0 flex flex-col gap-4">
                                <div className="p-4 bg-[#131315] rounded-lg border border-white/10 flex flex-col gap-3">
                                    <div className="text-xl font-bold text-white">
                                        {selectedMod.isFree ? 'Gratis' : `$${selectedMod.price.toFixed(2)} USD`}
                                    </div>

                                    {/* Action Buttons */}
                                    <div className="flex gap-2">
                                        <button
                                            onClick={() => addToCart(selectedMod)}
                                            className="flex-1 py-2.5 bg-[#3e90ff] hover:bg-[#2b7cee] text-white font-medium rounded-lg text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-2 cursor-pointer shadow-md"
                                        >
                                            Comprar
                                        </button>
                                        <button
                                            onClick={() => addToCart(selectedMod)}
                                            className="w-10 h-10 bg-[#1a1a1d] hover:bg-[#222225] border border-white/10 text-white rounded-lg flex items-center justify-center transition-all cursor-pointer"
                                        >
                                            <ShoppingCart size={16} />
                                        </button>
                                    </div>

                                    <button className="w-full py-2.5 bg-[#1a1a1d] hover:bg-[#222225] border border-white/10 text-white font-medium rounded-lg text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-2 cursor-pointer">
                                        <Gift size={14} />
                                        <span>Regalar</span>
                                    </button>

                                    <button className="w-full py-2.5 bg-[#1a1a1d] hover:bg-[#222225] border border-white/10 text-white font-medium rounded-lg text-xs uppercase tracking-wide transition-all flex items-center justify-center gap-2 cursor-pointer">
                                        <Bookmark size={14} />
                                        <span>Lista de deseos</span>
                                    </button>
                                </div>

                                {/* Metadata */}
                                <div className="p-4 bg-[#131315] rounded-lg border border-white/10 flex flex-col text-xs">
                                    {[
                                        { label: 'Desarrollador', value: selectedMod.developer || 'Ethernal Dev Team' },
                                        { label: 'Editor', value: selectedMod.publisher || 'Ethernal Client' },
                                        { label: 'Lanzamiento', value: selectedMod.releaseDate || '2025' },
                                        { label: 'Plataforma', value: 'Windows' }
                                    ].map((item, i) => (
                                        <div key={i} className="flex items-center justify-between py-2 border-b border-white/5 last:border-b-0">
                                            <span className="text-[#8b91a0]">{item.label}</span>
                                            <span className="text-white font-medium">{item.value}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Cart Modal / Sidebar */}
            <AnimatePresence>
                {showCart && (
                    <>
                        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setShowCart(false)} className="fixed inset-0 bg-[#0e0e10]/80 backdrop-blur-sm z-[100]" />
                        <motion.div initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }} className="fixed top-0 right-0 h-full w-80 sm:w-96 bg-[#131315] border-l border-white/10 z-[101] p-6 flex flex-col shadow-2xl">
                            <div className="flex items-center justify-between mb-6 pb-4 border-b border-white/10">
                                <h2 className="text-sm font-bold text-white uppercase tracking-widest">Mi Cesta</h2>
                                <button onClick={() => setShowCart(false)} className="w-8 h-8 flex items-center justify-center bg-[#1a1a1d] hover:bg-[#222225] rounded-lg text-white transition-colors border border-white/10 cursor-pointer"><X size={16} /></button>
                            </div>
                            <div className="flex-1 overflow-y-auto flex flex-col gap-3 scrollbar-none">
                                {cart.length === 0 ? (
                                    <div className="flex flex-col items-center justify-center mt-24 gap-3">
                                        <ShoppingBag size={40} className="opacity-20 text-white" />
                                        <p className="text-xs text-[#8b91a0] uppercase font-semibold tracking-wider">La cesta está vacía</p>
                                    </div>
                                ) : (
                                    cart.map((item) => (
                                        <div key={item.id} className="flex gap-3 p-2.5 bg-[#1a1a1d] rounded-lg border border-white/10 group hover:border-white/20 transition-all">
                                            <div className="w-12 h-16 rounded-lg overflow-hidden flex-shrink-0">
                                                <img src={item.image} className="w-full h-full object-cover" alt={item.name} />
                                            </div>
                                            <div className="flex-1 flex flex-col justify-center min-w-0">
                                                <h4 className="text-xs font-semibold text-white uppercase truncate tracking-tight mb-1">{item.name}</h4>
                                                <div className="flex items-center justify-between">
                                                    <span className="text-[#3e90ff] text-xs font-bold">${item.price.toFixed(2)}</span>
                                                    <button onClick={() => removeFromCart(item.id)} className="text-[11px] text-[#8b91a0] hover:text-[#c47a7a] transition-colors cursor-pointer">Eliminar</button>
                                                </div>
                                            </div>
                                        </div>
                                    ))
                                )}
                            </div>
                            {cart.length > 0 && (
                                <div className="mt-6 pt-4 border-t border-white/10 flex flex-col gap-4">
                                    <div className="flex justify-between items-center px-1">
                                        <span className="text-xs font-semibold text-[#8b91a0] uppercase tracking-wider">Subtotal</span>
                                        <span className="text-lg font-bold text-white">${totalPrice.toFixed(2)}</span>
                                    </div>
                                    <button className="w-full py-3 bg-[#3e90ff] hover:bg-[#2b7cee] text-white rounded-lg font-bold uppercase text-xs tracking-wider shadow-md active:scale-95 transition-all cursor-pointer">TRAMITAR PEDIDO</button>
                                </div>
                            )}
                        </motion.div>
                    </>
                )}
            </AnimatePresence>
        </div>
    );
};

export default Store;
