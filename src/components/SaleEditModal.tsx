import React, { useState } from 'react';
import { X } from 'lucide-react';
import { updateSale } from '../lib/portalStore';
import type { FileAttachment, PortalUser, SaleRecord, ShippingStatus } from '../types/portal';
import { AttachmentUploader } from './AttachmentField';

const SHIPPING_STATUSES: ShippingStatus[] = [
  'Yeni sipariş',
  'Hazırlanıyor',
  'Kargo bekliyor',
  'Kargoya verildi',
  'Tamamlandı',
];

interface SaleEditModalProps {
  sale: Partial<SaleRecord> & { id: string; council_id: string; unit_id: string };
  currentUser: PortalUser;
  onClose: () => void;
  onSaved: (updatedItemName: string) => void | Promise<void>;
}

export const SaleEditModal: React.FC<SaleEditModalProps> = ({
  sale,
  currentUser,
  onClose,
  onSaved,
}) => {
  const [itemName, setItemName] = useState(sale.item_name || '');
  const [productType, setProductType] = useState<'fiziki' | 'dijital' | 'hizmet'>(
    sale.product_type === 'fiziki' || sale.product_type === 'dijital' ? sale.product_type : 'hizmet'
  );
  const [quantity, setQuantity] = useState<number>(Number(sale.quantity ?? 1));
  const [listedPrice, setListedPrice] = useState<number>(
    Number(sale.listed_price ?? sale.amount_received ?? 0)
  );
  const [amountReceived, setAmountReceived] = useState<number>(Number(sale.amount_received ?? 0));
  const [saleDate, setSaleDate] = useState(sale.sale_date || new Date().toISOString().slice(0, 10));
  const [appointmentDate, setAppointmentDate] = useState(sale.appointment_date || '');
  const [appointmentTime, setAppointmentTime] = useState(sale.appointment_time || '');
  const [customerName, setCustomerName] = useState(sale.customer_name || '');
  const [customerInfo, setCustomerInfo] = useState(sale.customer_info || '');
  const [description, setDescription] = useState(sale.description || '');
  const [shipDueDate, setShipDueDate] = useState(sale.ship_due_date || '');
  const [shippingStatus, setShippingStatus] = useState<ShippingStatus>(
    (sale.shipping_status as ShippingStatus) || 'Yeni sipariş'
  );
  const [isShipped, setIsShipped] = useState(Number(sale.is_shipped || 0) === 1);
  const [shippedAt, setShippedAt] = useState(sale.shipped_at || '');
  const [trackingNumber, setTrackingNumber] = useState(sale.tracking_number || '');
  const [isCompleted, setIsCompleted] = useState(Number(sale.is_completed || 0) === 1);
  const [attachments, setAttachments] = useState<FileAttachment[]>(
    Array.isArray(sale.attachments) ? sale.attachments : []
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!itemName.trim()) {
      setError('Ürün veya hizmet adı boş bırakılamaz.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await updateSale(currentUser, sale, {
        item_name: itemName.trim(),
        quantity: Math.max(1, Math.round(Number(quantity) || 1)),
        customer_name: customerName.trim(),
        customer_info: customerInfo.trim(),
        listed_price: Math.max(0, Number(listedPrice) || 0),
        amount_received: Math.max(0, Number(amountReceived) || 0),
        sale_date: saleDate,
        appointment_date: appointmentDate,
        appointment_time: appointmentTime,
        description: description.trim(),
        product_type: productType,
        ship_due_date: shipDueDate,
        shipping_status: shippingStatus,
        is_shipped: isShipped,
        shipped_at: shippedAt,
        tracking_number: trackingNumber.trim(),
        is_completed: isCompleted,
        attachment_ids: attachments.map((a) => a.id),
      });
      await onSaved(itemName.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Satış kaydı güncellenemedi.');
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={() => !saving && onClose()}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto bg-[#0E0C12] border border-[#C4C9D4]/40 rounded-xl p-5 sm:p-6 space-y-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#C4C9D4]/20 pb-3">
          <div>
            <h4 className="font-serif text-xl font-semibold text-white">Satış Kaydını Düzenle</h4>
            <p className="text-xs text-[#B8BDC7] mt-0.5">
              {sale.unit_name || '-'} · Kayıt No: <span className="font-mono">{sale.id}</span>
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="p-1.5 rounded-lg border border-[#C4C9D4]/30 text-[#D1D5DB] hover:text-white cursor-pointer disabled:opacity-50"
            title="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="rounded-lg border border-rose-500/45 bg-rose-950/40 px-3 py-2 text-xs text-rose-100">
            {error}
          </div>
        )}

        {sale.inventory_id && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-950/25 px-3 py-2 text-[11px] text-amber-100">
            Bu kayıt bir stok ürününe bağlıdır. Satış bilgilerini düzenlemek bağlı ürün stoğunu
            otomatik olarak yeniden ayarlamaz.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="sm:col-span-2">
            <label className="block text-xs text-[#D1D5DB] mb-1">Ürün veya Hizmet Adı *</label>
            <input
              type="text"
              required
              maxLength={200}
              value={itemName}
              onChange={(e) => setItemName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            />
          </div>

          <div>
            <label className="block text-xs text-[#D1D5DB] mb-1">Ürün Türü</label>
            <select
              value={productType}
              onChange={(e) =>
                setProductType(e.target.value as 'fiziki' | 'dijital' | 'hizmet')
              }
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            >
              <option value="hizmet">Hizmet</option>
              <option value="fiziki">Fiziki Ürün</option>
              <option value="dijital">Dijital Ürün</option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-[#D1D5DB] mb-1">Adet</label>
            <input
              type="number"
              min={1}
              max={100000}
              value={quantity}
              onChange={(e) => setQuantity(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-[#D1D5DB] mb-1">Liste / Normal Fiyatı (TL)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={listedPrice}
              onChange={(e) => setListedPrice(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-[#D1D5DB] mb-1">Alınan Ücret (TL)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={amountReceived}
              onChange={(e) => setAmountReceived(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
            />
          </div>

          <div>
            <label className="block text-xs text-[#D1D5DB] mb-1">Satış Tarihi</label>
            <input
              type="date"
              required
              value={saleDate}
              onChange={(e) => setSaleDate(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs text-[#D1D5DB] mb-1">Randevu Tarihi</label>
              <input
                type="date"
                value={appointmentDate}
                onChange={(e) => setAppointmentDate(e.target.value)}
                className="w-full px-2.5 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-[#D1D5DB] mb-1">Randevu Saati</label>
              <input
                type="time"
                value={appointmentTime}
                onChange={(e) => setAppointmentTime(e.target.value)}
                className="w-full px-2.5 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs text-[#D1D5DB] mb-1">Müşteri İsim Soyisim</label>
            <input
              type="text"
              maxLength={150}
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs text-[#D1D5DB] mb-1">
              Müşteri Bilgileri (İletişim, Adres veya Notlar)
            </label>
            <textarea
              rows={2}
              maxLength={500}
              value={customerInfo}
              onChange={(e) => setCustomerInfo(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
            />
          </div>
        </div>

        {productType === 'fiziki' && (
          <div className="rounded-lg border border-[#C4C9D4]/25 bg-[#070609] p-3 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Kargo Durumu</label>
                <select
                  value={shippingStatus}
                  onChange={(e) => setShippingStatus(e.target.value as ShippingStatus)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
                >
                  {SHIPPING_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Hedef Kargo Tarihi</label>
                <input
                  type="date"
                  value={shipDueDate}
                  onChange={(e) => setShipDueDate(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
                />
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Kargo Takip No</label>
                <input
                  type="text"
                  maxLength={120}
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Kargoya Veriliş Tarihi</label>
                <input
                  type="date"
                  value={shippedAt}
                  onChange={(e) => setShippedAt(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0E0C12] text-white"
                />
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-white cursor-pointer">
              <input
                type="checkbox"
                checked={isShipped}
                onChange={(e) => {
                  setIsShipped(e.target.checked);
                  if (e.target.checked && shippingStatus === 'Yeni sipariş') {
                    setShippingStatus('Kargoya verildi');
                  }
                }}
                className="accent-white"
              />
              <span>Kargoya verildi olarak işaretle</span>
            </label>
          </div>
        )}

        <div>
          <label className="block text-xs text-[#D1D5DB] mb-1">Satış Açıklaması</label>
          <textarea
            rows={2}
            maxLength={2000}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
          />
        </div>

        <label className="flex items-center gap-2.5 p-3 rounded-lg border border-emerald-500/35 bg-emerald-950/25 text-xs text-emerald-100 cursor-pointer">
          <input
            type="checkbox"
            checked={isCompleted}
            onChange={(e) => setIsCompleted(e.target.checked)}
            className="accent-emerald-400 w-4 h-4 shrink-0"
          />
          <span>Satış / randevu / teslimat tamamlandı olarak işaretli</span>
        </label>

        <AttachmentUploader
          attachments={attachments}
          onChange={setAttachments}
          currentUser={currentUser}
          category="satis"
          unitId={sale.unit_id}
          councilId={sale.council_id}
          label="Fotoğraf veya Belgeler (Mevcutlar / Yeni Ekle)"
        />

        <div className="flex justify-end gap-2 pt-2 border-t border-[#C4C9D4]/20">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="px-4 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#0B090E] text-white hover:border-white cursor-pointer disabled:opacity-50"
          >
            Vazgeç
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer disabled:opacity-60"
          >
            {saving ? 'Kaydediliyor...' : 'Değişiklikleri Kaydet'}
          </button>
        </div>
      </form>
    </div>
  );
};
