import React, { useState, useRef, useEffect } from 'react';
import { FirmDetails } from '../../types';
import { UploadIcon, TrashIcon } from '../../constants';
import { inputClassic } from '../../utils/formStyles';
import { formatNumberWithCommas, parseFormattedNumber } from '../../utils/formatting';
import NairaSymbol from '../NairaSymbol';
import { useUI } from '../../contexts/UIContext';
import { LEGAL_ENTITY_TYPES, formatFirmLegalName } from '../../utils/professionalIdentity';

interface FirmDetailsFormProps {
  firmDetails: FirmDetails;
  onUpdateFirmDetails: (details: FirmDetails) => void;
  onClose: () => void;
}

const FirmDetailsForm: React.FC<FirmDetailsFormProps> = ({ firmDetails, onUpdateFirmDetails, onClose }) => {
  const { addToast } = useUI();
  const [name, setName] = useState(firmDetails.name);
  // UX-04 (double-submit guard): a fast second click before the modal closes
  // re-fired the firm-details write — the button now disables itself.
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [address, setAddress] = useState(firmDetails.address);
  const [logoUrl, setLogoUrl] = useState(firmDetails.logoUrl || '');
  const [letterheadUrl, setLetterheadUrl] = useState(firmDetails.letterheadUrl || '');
  const [revenueTarget, setRevenueTarget] = useState(firmDetails.monthlyRevenueTarget || 5000000);
  const [headerTextColor, setHeaderTextColor] = useState(firmDetails.headerTextColor || '#111827'); // Default dark slate
  // LEGAL FORM (user feedback 2026-09-12): the firm name alone "seems a
  // little unprofessional cause there is not LTD or Cooperative or The
  // Estate of X" — the legal form rides on the name in the app header and
  // every piece of correspondence.
  const [legalEntityType, setLegalEntityType] = useState(firmDetails.legalEntityType || '');
  const [legalEntityCustom, setLegalEntityCustom] = useState(firmDetails.legalEntityCustom || '');
  const [defaultStateOfPractice, setDefaultStateOfPractice] = useState(firmDetails.defaultStateOfPractice || 'Lagos');

  // Hidden file inputs refs
  const logoInputRef = useRef<HTMLInputElement>(null);
  const letterheadInputRef = useRef<HTMLInputElement>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>, setter: React.Dispatch<React.SetStateAction<string>>) => {
      const file = e.target.files?.[0];
      if (file) {
          const reader = new FileReader();
          reader.onloadend = () => {
              setter(reader.result as string);
          };
          reader.readAsDataURL(file);
      }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!name.trim()) { addToast('Firm name is required.', { type: 'error' }); return; }

    setIsSubmitting(true);
    try {
        onUpdateFirmDetails({
            ...firmDetails,
            name,
            address,
            legalEntityType,
            ...(legalEntityType === 'Other' ? { legalEntityCustom } : { legalEntityCustom: '' }),
            logoUrl,
            letterheadUrl,
            monthlyRevenueTarget: revenueTarget,
            headerTextColor,
            defaultStateOfPractice,
        });
        onClose();
    } finally {
        setIsSubmitting(false);
    }
  };

    const commonInputClass = inputClassic;
  
  const renderImageUpload = (
      label: string, 
      imageUrl: string, 
      setter: React.Dispatch<React.SetStateAction<string>>, 
      inputRef: React.RefObject<HTMLInputElement>,
      helperText?: string
  ) => (
      <div className="border border-slate-200 dark:border-zinc-700 rounded-lg p-4 bg-white dark:bg-zinc-800 hover:border-primary-400 dark:hover:border-primary-600 transition-all duration-300 group shadow-sm hover:shadow-sm cursor-default">
          <div className="flex justify-between items-start mb-3">
            <label className="block text-sm font-bold text-slate-700 dark:text-dim-300 group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">{label}</label>
          </div>
          
          <div className="flex items-start gap-4">
              <div className="w-24 h-24 flex-shrink-0 bg-slate-100 dark:bg-zinc-700 rounded-md border border-dashed border-slate-300 dark:border-zinc-600 flex items-center justify-center overflow-hidden relative group/image">
                  {imageUrl ? (
                      <>
                          <img src={imageUrl} alt={label} className="w-full h-full object-contain" />
                          <button 
                              type="button"
                              onClick={() => setter('')}
                              className="absolute inset-0 bg-black/50 flex items-center justify-center opacity-0 group-hover/image:opacity-100 transition-opacity text-white"
                          >
                              <TrashIcon className="w-6 h-6" />
                          </button>
                      </>
                  ) : (
                      <span className="text-xs text-dim-400 text-center px-1">No Image</span>
                  )}
              </div>
              <div className="flex-grow flex flex-col justify-between h-24">
                  <div className="flex-grow pr-2">
                      <p className="text-xs text-slate-500 dark:text-dim-400 transition-all duration-300 origin-left group-hover:scale-105 group-hover:text-slate-800 dark:group-hover:text-dim-200 leading-relaxed">
                          {helperText || "Recommended: PNG or JPG. Max 2MB."}
                      </p>
                  </div>
                  <div>
                    <input autoComplete="off" data-lpignore="true"  
                        type="file" 
                        ref={inputRef} 
                        className="hidden" 
                        accept="image/png, image/jpeg, image/jpg" 
                        onChange={(e) => handleFileUpload(e, setter)}
                    />
                    <button 
                        type="button"
                        onClick={() => inputRef.current?.click()}
                        className="px-4 py-2 bg-white dark:bg-zinc-700 border border-slate-300 dark:border-zinc-600 rounded-md text-sm font-medium text-slate-700 dark:text-dim-200 hover:bg-slate-50 dark:hover:bg-zinc-600 flex items-center gap-2 transition-colors shadow-sm"
                    >
                        <UploadIcon className="w-4 h-4" />
                        {imageUrl ? 'Change Image' : 'Upload Image'}
                    </button>
                  </div>
              </div>
          </div>
      </div>
  );

  const PROFESSIONAL_COLORS = [
    { label: 'Slate Black', value: '#111827' },
    { label: 'Navy Blue', value: '#1e3a8a' },
    { label: 'Dark Green', value: '#064e3b' },
    { label: 'Maroon', value: '#7f1d1d' },
    { label: 'Deep Purple', value: '#581c87' },
    { label: 'Pure White', value: '#FFFFFF' },
    { label: 'Cream', value: '#FEF3C7' },
    { label: 'Light Gray', value: '#F3F4F6' },
  ];

  return (
    <form onSubmit={handleSubmit} className="space-y-3">
      <div className="space-y-3">
          <h4 className="font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-zinc-700 pb-2">Basic Information</h4>
          <div>
            <label htmlFor="firmName" className="block text-sm font-medium text-slate-700 dark:text-dim-300 mb-1">Firm Name</label>
            <input autoComplete="off" data-lpignore="true"  type="text" id="firmName" value={name} onChange={e => setName(e.target.value)} className={commonInputClass} required />
          </div>

          {/* ─── Legal Form — rides on the name in correspondence ─── */}
          <div className="border border-slate-200 dark:border-zinc-700 rounded-lg p-3 bg-slate-50 dark:bg-zinc-800/60">
            <label htmlFor="legalEntityType" className="block text-sm font-medium text-slate-700 dark:text-dim-300 mb-1">
              Legal Form <span className="text-xs text-dim-400">(shows as “{formatFirmLegalName({ name: name || 'Firm Name', legalEntityType, legalEntityCustom })}” in emails &amp; receipts)</span>
            </label>
            <select
              id="legalEntityType"
              value={legalEntityType}
              onChange={e => setLegalEntityType(e.target.value)}
              className={commonInputClass}
            >
              <option value="">Not specified — name as-is</option>
              {LEGAL_ENTITY_TYPES.map(t => (
                <option key={t} value={t}>{t === 'Other' ? 'Other (e.g. The Estate of X)' : t}</option>
              ))}
            </select>
            {legalEntityType === 'Other' && (
              <input autoComplete="off" data-lpignore="true" type="text" value={legalEntityCustom} onChange={e => setLegalEntityCustom(e.target.value)} placeholder="e.g. The Estate of Chief A. N. Other" className={commonInputClass + ' mt-2'} />
            )}
          </div>

          <div>
            <label htmlFor="firmAddress" className="block text-sm font-medium text-slate-700 dark:text-dim-300 mb-1">Office Address</label>
            <textarea id="firmAddress" value={address} onChange={e => setAddress(e.target.value)} rows={3} className={commonInputClass} required />
          </div>
          
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
               <div>
                <label htmlFor="revenueTarget" className="block text-sm font-medium text-slate-700 dark:text-dim-300 mb-1">Monthly Revenue Goal (<NairaSymbol/>)</label>
                <input autoComplete="off" data-lpignore="true"  
                    type="text" 
                    id="revenueTarget" 
                    value={formatNumberWithCommas(revenueTarget)} 
                    onChange={e => setRevenueTarget(parseFormattedNumber(e.target.value))} 
                    className={commonInputClass} 
                />
                <p className="text-xs text-slate-500 dark:text-dim-400 mt-1">For financial reporting targets.</p>
              </div>
              
               <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/20 dark:text-amber-200">
                <p className="font-semibold">Tax configuration moved to Financials → Tax &amp; Compliance.</p>
                <p className="mt-1 text-xs">This form no longer assigns a default VAT rate. Existing invoice tax values are retained as historical records and should be reconciled against a reviewed rule.</p>
              </div>

              {/* ─── Default State of Practice ─── */}
              <div>
                <label htmlFor="defaultStateOfPractice" className="block text-sm font-medium text-slate-700 dark:text-dim-300 mb-1">Default State of Practice</label>
                <select
                    id="defaultStateOfPractice"
                    value={defaultStateOfPractice}
                    onChange={e => setDefaultStateOfPractice(e.target.value)}
                    className={commonInputClass}
                >
                    <option value="Lagos">Lagos State</option>
                    <option value="FCT">Federal Capital Territory (FCT)</option>
                    <option value="Rivers">Rivers State</option>
                    <option value="Delta">Delta State</option>
                    <option value="Edo">Edo State</option>
                    <option value="Oyo">Oyo State</option>
                    <option value="Ogun">Ogun State</option>
                    <option value="Ondo">Ondo State</option>
                    <option value="Osun">Osun State</option>
                    <option value="Ekiti">Ekiti State</option>
                    <option value="Kwara">Kwara State</option>
                    <option value="Kogi">Kogi State</option>
                    <option value="Niger">Niger State</option>
                    <option value="Nasarawa">Nasarawa State</option>
                    <option value="Benue">Benue State</option>
                    <option value="Plateau">Plateau State</option>
                    <option value="Kaduna">Kaduna State</option>
                    <option value="Kano">Kano State</option>
                    <option value="Katsina">Katsina State</option>
                    <option value="Jigawa">Jigawa State</option>
                    <option value="Kebbi">Kebbi State</option>
                    <option value="Sokoto">Sokoto State</option>
                    <option value="Zamfara">Zamfara State</option>
                    <option value="Adamawa">Adamawa State</option>
                    <option value="Bauchi">Bauchi State</option>
                    <option value="Borno">Borno State</option>
                    <option value="Gombe">Gombe State</option>
                    <option value="Taraba">Taraba State</option>
                    <option value="Yobe">Yobe State</option>
                    <option value="Abia">Abia State</option>
                    <option value="Anambra">Anambra State</option>
                    <option value="Enugu">Enugu State</option>
                    <option value="Imo">Imo State</option>
                    <option value="Ebonyi">Ebonyi State</option>
                    <option value="Cross River">Cross River State</option>
                    <option value="Akwa Ibom">Akwa Ibom State</option>
                    <option value="Bayelsa">Bayelsa State</option>
                </select>
                <p className="text-xs text-slate-500 dark:text-zinc-400 mt-1">All AI-generated drafts will default to this jurisdiction's court hierarchy and procedural rules unless explicitly specified otherwise. For property documents, ARIA applies the tenancy / recovery of premises law of the state where the property is located.</p>
              </div>
          </div>

      </div>

      <div className="space-y-3">
          <h4 className="font-semibold text-slate-900 dark:text-white border-b border-slate-200 dark:border-zinc-700 pb-2">Branding Assets</h4>
          {renderImageUpload("Firm Logo", logoUrl, setLogoUrl, logoInputRef, "Upload a clear PNG or JPG of your logo. This will appear on invoices, emails, and the top navigation bar.")}
          {renderImageUpload("Letterhead Background", letterheadUrl, setLetterheadUrl, letterheadInputRef, "Upload a full A4 image (210x297mm). This acts as the background for all generated PDFs. The firm name and address will be overlaid on top.")}
      </div>

      <div className="pt-4 flex justify-end space-x-2 border-t border-slate-200 dark:border-zinc-700">
        <button type="button" onClick={onClose} className="px-4 py-2 bg-slate-200 dark:bg-dim-600 text-slate-800 dark:text-dim-200 rounded-lg font-semibold hover:bg-slate-300 dark:hover:bg-zinc-700 dark:hover:bg-dim-500 transition-colors">Cancel</button>
        <button type="submit" disabled={isSubmitting} className="px-6 py-2 bg-primary-600 text-white rounded-lg font-semibold hover:bg-primary-700 transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed">{isSubmitting ? 'Saving…' : 'Save Changes'}</button>
      </div>
    </form>
  );
};
export default FirmDetailsForm;
