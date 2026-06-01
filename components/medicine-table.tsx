'use client';

import { CalendarPlus, Check, Pencil, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Medicine, useAppStore } from '@/lib/app-store';
import { daysUntil, formatExpiryStatus } from '@/lib/date-utils';

interface MedicineTableProps {
  medicines: Medicine[];
  showDelete?: boolean;
}

export default function MedicineTable({ medicines, showDelete = false }: MedicineTableProps) {
  const { getMember, deleteMedicine, updateMedicine, calendarUrlForMedicine } = useAppStore();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [quantityDraft, setQuantityDraft] = useState('');

  const startEdit = (medicine: Medicine) => {
    setEditingId(medicine.id);
    setQuantityDraft(String(medicine.quantity));
  };

  const saveEdit = async (medicine: Medicine) => {
    const quantity = Number(quantityDraft);
    if (!Number.isFinite(quantity) || quantity < 0) return;

    await updateMedicine(medicine.id, { quantity });
    setEditingId(null);
    setQuantityDraft('');
  };

  return (
    <div className="bg-white rounded-lg border border-slate-200 overflow-hidden">
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50">
              <th className="text-left px-6 py-3 font-semibold text-slate-900">Medicine</th>
              <th className="text-left px-6 py-3 font-semibold text-slate-900">Assigned To</th>
              <th className="text-left px-6 py-3 font-semibold text-slate-900">Quantity</th>
              <th className="text-left px-6 py-3 font-semibold text-slate-900">Expiry Date</th>
              <th className="text-center px-6 py-3 font-semibold text-slate-900">Action</th>
            </tr>
          </thead>
          <tbody>
            {medicines.map((medicine) => {
              const member = getMember(medicine.assignedToId);
              const daysLeft = daysUntil(medicine.expiryDate);
              const urgent = daysLeft <= 30 || medicine.quantity <= medicine.lowStockAt;

              return (
                <tr key={medicine.id} className="border-b border-slate-200 hover:bg-slate-50 transition">
                  <td className="px-4 py-4 md:px-6">
                    <div className="flex items-center gap-3">
                      <img src={medicine.image} alt={medicine.name} className="w-10 h-10 rounded object-cover" />
                      <div>
                        <p className="font-medium text-slate-900">{medicine.name}</p>
                        <p className="text-xs text-slate-500">{medicine.category} - {medicine.use}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-4 md:px-6 text-slate-600">{member ? `${member.name} (${member.role})` : 'Unassigned'}</td>
                  <td className="px-4 py-4 md:px-6 text-slate-600">
                    {editingId === medicine.id ? (
                      <input
                        type="number"
                        min={0}
                        value={quantityDraft}
                        onChange={(event) => setQuantityDraft(event.target.value)}
                        className="w-24 rounded border border-slate-300 px-2 py-1 text-sm"
                        aria-label={`Quantity for ${medicine.name}`}
                      />
                    ) : (
                      <>
                        {medicine.quantity} {medicine.unit}
                      </>
                    )}
                    {medicine.quantity <= medicine.lowStockAt && <p className="text-xs text-red-600 mt-1">Low stock</p>}
                  </td>
                  <td className="px-4 py-4 md:px-6">
                    <span className={urgent ? 'text-orange-600' : 'text-slate-600'}>{medicine.expiryDate}</span>
                    <p className="text-xs text-slate-500 mt-1">{formatExpiryStatus(medicine.expiryDate)}</p>
                  </td>
                  <td className="px-4 py-4 md:px-6">
                    <div className="flex items-center justify-center gap-2">
                      <Button asChild variant="outline" size="sm" className="text-teal-600 border-teal-600 hover:bg-teal-50">
                        <a href={calendarUrlForMedicine(medicine)} target="_blank" rel="noreferrer">
                          <CalendarPlus className="w-4 h-4" />
                          Calendar
                        </a>
                      </Button>
                      {editingId === medicine.id ? (
                        <>
                          <Button onClick={() => saveEdit(medicine)} variant="outline" size="icon-sm" className="text-green-700" aria-label={`Save ${medicine.name}`}>
                            <Check className="w-4 h-4" />
                          </Button>
                          <Button onClick={() => setEditingId(null)} variant="ghost" size="icon-sm" aria-label={`Cancel editing ${medicine.name}`}>
                            <X className="w-4 h-4" />
                          </Button>
                        </>
                      ) : (
                        <Button onClick={() => startEdit(medicine)} variant="ghost" size="icon-sm" aria-label={`Edit ${medicine.name}`}>
                          <Pencil className="w-4 h-4" />
                        </Button>
                      )}
                      {showDelete && (
                        <Button
                          onClick={() => deleteMedicine(medicine.id)}
                          variant="ghost"
                          size="icon-sm"
                          className="text-red-600"
                          aria-label={`Delete ${medicine.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </Button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
