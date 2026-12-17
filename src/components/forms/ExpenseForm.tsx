import React, { useState, useEffect } from 'react';
import { Expense, Matter } from '../../types';
import { formatNumberWithCommas, parseFormattedNumber, formatNaira } from '../../utils/formatting';
import { CalendarIcon, SaveIcon, XIcon, OfficeBuildingIcon, InfoIcon } from '../../constants';
import { Receipt } from 'lucide-react';
import { inputModern } from '../../utils/formStyles';
import { useUI } from '../../contexts/UIContext';
import { useProduct } from '../../contexts/ProductContext';
import NairaSymbol from '../NairaSymbol';

interface ExpenseFormProps {
  matter: Matter;
  expenseToEdit?: Expense;
  onAddExpense: (expense: Omit<Expense, 'id'>) => void;
  onUpdateExpense: (expense: Expense) => void;
  onClose: () => void;
}

const ExpenseForm: React.FC<ExpenseFormProps> = ({ matter, expenseToEdit, onAddExpense, onUpdateExpense, onClose }) => {
  const { addToast } = useUI();
  const { hasPropertyFeatures } = useProduct();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [date, setDate] = useState(new Date().toISOString().split('T')[0]);
  const [amount, setAmount] = useState(0);
  const [description, setDescription] = useState('');
  const [isBillable, setIsBillable] = useState(true);

  const isEditing = !!expenseToEdit;

  useEffect(() => {
    if (isEditing && expenseToEdit) {
      setDate(expenseToEdit.date);
      setAmount(expenseToEdit.amount);
      setDescription(expenseToEdit.description);
      setIsBillable(expenseToEdit.isBillable);
    }
  }, [isEditing, expenseToEdit]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!description.trim() || amount <= 0) {
      addToast("Please provide a valid description and amount.", { type: 'info' });
      return;
    }
    /* Added firmId to satisfy Omit<Expense, "id"> interface */
    const expenseData: Omit<Expense, 'id'> = {
      firmId: matter.firmId,
      matterId: matter.id,
      date,
      amount,
      description,
      isBillable,
      billedInInvoiceId: null,
      taxDeductibility: undefined
    };
    setIsSubmitting(true);
    try {
      if (isEditing && expenseToEdit) {
        await onUpdateExpense({ ...expenseToEdit, ...expenseData });
      } else {
        await onAddExpense(expenseData);
      }
      onClose();
    } finally {
      setIsSubmitting(false);
    }
  };

    const commonInputClass = inputModern;
    const labelClass = "block text-xs font-semibold text-slate-500 dark:text-zinc-400 mb-1.5 ml-0.5";

    return (
        <form onSubmit={handleSubmit} className="flex flex-col gap-4 -m-2">
            <div className="space-y-2 sm:space-y-3 pb-6">
                {/* Financial Disbursement Section */}
                <div className="p-3 sm:p-4 bg-white dark:bg-zinc-800 rounded-lg border border-slate-200 dark:border-zinc-700 shadow-sm space-y-3">
                    <div className="flex items-center gap-4 mb-2 px-1">
                        <div className="p-1.5 bg-emerald-600 text-white rounded-lg shadow-sm ring-2 ring-emerald-500/10">
                            <Receipt className="w-3.5 h-3.5" />
                        </div>
                        <div>
                            <p className="text-2xs font-bold text-emerald-600 dark:text-emerald-400/70 uppercase tracking-widest leading-none mb-0.5">Details</p>
                            <h3 className="text-base font-black text-slate-800 dark:text-white tracking-tight">Matter Association</h3>
                        </div>
                    </div>

                    <div className="space-y-2 group">
                        <label className={labelClass}>{hasPropertyFeatures ? 'Property' : 'Case'} Association</label>
                        <div className="relative">
                            <OfficeBuildingIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                            <div className={`${commonInputClass} pl-11 bg-slate-50 dark:bg-zinc-900/50 flex items-center`}>
                                {matter.title}
                            </div>
                        </div>
                    </div>

                    <div className="space-y-2 group">
                        <label htmlFor="description" className={labelClass}>Description</label>
                        <textarea id="description" value={description} onChange={e => setDescription(e.target.value)} rows={3} className={`${commonInputClass} resize-none`} placeholder="What was this expense for?" required />
                    </div>
                </div>

                {/* Allocation Parameters */}
                <div className="p-3 sm:p-4 bg-slate-50/50 dark:bg-zinc-800/30 rounded-lg border border-slate-100 dark:border-zinc-700/50 shadow-sm space-y-3">
                    <div className="flex items-center gap-4 px-1">
                        <div className="p-1.5 bg-primary-600 text-white rounded-lg shadow-sm ring-2 ring-primary-500/10">
                            <CalendarIcon className="w-3.5 h-3.5" />
                        </div>
                        <div>
                            <p className="text-2xs font-bold text-primary-600 dark:text-primary-300/70 uppercase tracking-widest leading-none mb-0.5">Finance</p>
                            <h3 className="text-base font-black text-slate-800 dark:text-white tracking-tight">Amount & Date</h3>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                        <div className="space-y-2 group">
                            <label htmlFor="date" className={labelClass}>Date</label>
                            <div className="relative">
                                <CalendarIcon className="absolute left-4 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
                                <input autoComplete="off" data-lpignore="true"  type="date" id="date" value={date} onChange={e => setDate(e.target.value)} className={`${commonInputClass} pl-11`} required />
                            </div>
                        </div>
                        <div className="space-y-2 group">
                            <label htmlFor="amount" className={labelClass}>Transaction Amount (₦)</label>
                            <div className="relative">
                                <div className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-bold text-slate-400"><NairaSymbol /></div>
                                <input autoComplete="off" data-lpignore="true"  type="text" id="amount" value={formatNumberWithCommas(amount)} onChange={e => setAmount(parseFormattedNumber(e.target.value))} className={`${commonInputClass} pl-10`} required />
                            </div>
                        </div>
                    </div>                    <div className="flex flex-wrap justify-between items-center gap-4 p-3 sm:p-4 bg-white dark:bg-zinc-900 rounded-2xl border border-slate-100 dark:border-zinc-800 shadow-sm transition-all group">
                         <label htmlFor="isBillable" className="flex items-center gap-4 cursor-pointer">
                            <div className={`p-1.5 rounded-lg transition-colors ${isBillable ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-600 dark:text-emerald-400 dark:bg-emerald-900/30' : 'bg-slate-100 dark:bg-zinc-800 text-slate-400 dark:bg-zinc-800 dark:text-zinc-600'}`}>
                                <Receipt className="w-3.5 h-3.5" />
                            </div>
                            <div>
                                <p className="text-2xs font-black text-slate-700 dark:text-zinc-300 uppercase tracking-widest leading-none mb-1">Billable Expense</p>
                                <p className="text-3xs font-bold text-slate-400 dark:text-zinc-500 uppercase tracking-tight">Include in Next Invoice</p>
                            </div>
                            <input autoComplete="off" data-lpignore="true"  type="checkbox" id="isBillable" checked={isBillable} onChange={e => setIsBillable(e.target.checked)} className="hidden" />
                        </label>

                    </div>
                    <div className="flex gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
                        <InfoIcon className="mt-0.5 h-4 w-4 flex-shrink-0" />
                        <p>Tax deductibility is not determined here. Record supporting details and review the classification in Operations → Financials → Tax &amp; Compliance.</p>
                    </div>
                </div>
            </div>

            <div className="sticky bottom-0 left-0 right-0 pt-4 sm:pt-8 bg-white dark:bg-zinc-900 border-t border-slate-100 dark:border-zinc-800 flex flex-wrap-reverse sm:justify-end gap-2 sm:gap-3 z-20 pb-safe-extra">
                <button type="button" onClick={onClose} className="flex-1 sm:flex-none px-6 sm:px-10 py-2.5 bg-slate-100 dark:bg-zinc-800 text-slate-600 dark:text-zinc-400 text-xs font-semibold rounded-lg sm:rounded-2xl hover:bg-slate-200 dark:hover:bg-zinc-700 transition-all flex items-center justify-center gap-2">
                    <XIcon className="w-4 h-4" /> Cancel
                </button>
                <button type="submit" disabled={isSubmitting} className="flex-1 sm:flex-none px-8 sm:px-12 py-2.5 bg-primary-600 text-white text-xs font-semibold rounded-lg sm:rounded-2xl shadow-2xl shadow-primary-500/30 hover:bg-primary-700 hover:scale-[1.02] active:scale-[0.98] transition-all flex items-center justify-center gap-2 disabled:opacity-50">
                    <SaveIcon className="w-4 h-4" /> {isEditing ? 'Save Changes' : 'Create Expense'}
                </button>
            </div>
        </form>
    );
};

export default ExpenseForm;
