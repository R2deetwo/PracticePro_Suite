
import React, { useState, useEffect } from 'react';

interface AccordionItemProps {
  title: string | React.ReactNode;
  children: React.ReactNode;
  defaultOpen?: boolean;
  isOpen?: boolean;
  onToggle?: () => void;
  id?: string;
}

const ChevronDownIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 transition-transform duration-300" viewBox="0 0 20 20" fill="currentColor">
        <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
    </svg>
);

export const AccordionItem: React.FC<AccordionItemProps> = ({ title, children, defaultOpen = false, isOpen: controlledIsOpen, onToggle, id }) => {
  const [internalIsOpen, setInternalIsOpen] = useState(defaultOpen);

  const isOpen = controlledIsOpen !== undefined ? controlledIsOpen : internalIsOpen;

  const handleToggle = () => {
      if (onToggle) {
          onToggle();
      } else {
          setInternalIsOpen(!internalIsOpen);
      }
  };

  return (
    // HELP CENTER SCROLL STABILITY (2026-12-23): the anchor offset follows the
    // MEASURED sticky header height via the --help-sticky-top custom property
    // written by HelpView's ResizeObserver (header height + breathing room).
    // The 6rem fallback preserves the old fixed 6rem offset wherever the
    // property is not set. Never a hard-coded viewport assumption again.
    <div id={id} className="border-b border-slate-200 dark:border-dim-700 scroll-mt-[var(--help-sticky-top,6rem)]">
      <button
        onClick={handleToggle}
        className="w-full flex justify-between items-center text-left py-4 px-2 group rounded-md transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 dark:hover:bg-zinc-800/60"
        aria-expanded={isOpen}
      >
        {/* Dark collapsed foreground uses the semantic STRONG role (zinc-100
            on zinc-900 ≈ 15.7:1). The theme-inverted dim scale made the old
            dim-ramp dark variant resolve to a DARK foreground (#3F3F46 ≈ 1.5:1) —
            collapsed titles looked disabled/unreadable. Light mode unchanged
            (text-dim-800). Expanded rows keep the product accent. */}
        <span className={`font-semibold text-lg transition-colors ${isOpen ? 'text-primary-600 dark:text-primary-400' : 'text-dim-800 dark:text-strong group-hover:text-primary-600 dark:group-hover:text-primary-400'}`}>{title}</span>
        {/* Chevron: semantic MUTED role in dark (zinc-400, clearly discernible
            on zinc-900), product accent on hover and while expanded; rotation
            stays on the transform transition. */}
        <span className={`text-dim-400 dark:text-muted group-hover:text-primary-500 dark:group-hover:text-primary-400 transition-[transform,color] duration-300 ${isOpen ? 'rotate-180 text-primary-600 dark:text-primary-400' : ''}`}>
            <ChevronDownIcon />
        </span>
      </button>
      <div className={`overflow-hidden transition-all duration-300 ease-in-out ${isOpen ? 'max-h-[2000px] opacity-100' : 'max-h-0 opacity-0'}`}>
        {/* Dark body copy uses the semantic BODY role (zinc-300 ≈ 11.5:1 on
            zinc-900). The old dim-ramp body variant resolved to #52525B — dark
            grey on a near-black surface — for every element that inherits the
            wrapper instead of carrying its own colour. Light mode unchanged. */}
        <div className="p-4 pt-0 text-slate-600 dark:text-body prose prose-sm dark:prose-invert max-w-none">
          {children}
        </div>
      </div>
    </div>
  );
};

interface AccordionProps {
    children: React.ReactNode;
    className?: string;
}

const Accordion: React.FC<AccordionProps> = ({ children, className }) => {
    return <div className={`border-t border-slate-200 dark:border-dim-700 ${className || ''}`}>{children}</div>
}

export default Accordion;
