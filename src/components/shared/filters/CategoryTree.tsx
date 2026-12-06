'use client';

import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { cn } from '@/components/ui/utils';
import type { Category } from '@/lib/api';
import { findCategoryPath } from '@/utils/categoryTree';

interface CategoryTreeProps {
  categories: Category[];
  selectedId?: number;
  onSelect: (id: number | undefined) => void;
}

function buttonClass(active: boolean) {
  return cn(
    'min-h-11 w-full rounded-full px-4 py-2 text-left typo-body-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    active
      ? 'bg-primary text-primary-foreground shadow-sm hover:bg-primary/80'
      : 'bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground',
  );
}

export default function CategoryTree({ categories, selectedId, onSelect }: CategoryTreeProps) {
  const tCommon = useTranslations('common');
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
  const selectedPath = findCategoryPath(categories, selectedId);

  function renderCategory(category: Category): ReactNode {
    const id = Number(category.id);
    const children = category.children ?? [];
    const isSelected = id === selectedId;
    const onPath = selectedPath.includes(category);
    const isExpanded = expandedIds.has(id) || (onPath && !isSelected);

    return (
      <li key={id}>
        <button
          type="button"
          aria-pressed={isSelected}
          aria-expanded={children.length ? isExpanded : undefined}
          className={buttonClass(onPath)}
          onClick={() => {
            if (children.length) {
              setExpandedIds((prev) => {
                const next = new Set(prev);
                if (isExpanded) next.delete(id);
                else next.add(id);
                return next;
              });
            }
            onSelect(id);
          }}
        >
          <span className="flex items-center justify-between">
            <span>{category.name}</span>
            {children.length > 0 && (
              <span className="typo-label ml-1" aria-hidden="true">{isExpanded ? '▲' : '▼'}</span>
            )}
          </span>
        </button>
        {children.length > 0 && isExpanded && (
          <ul className="ml-3 mt-1 flex flex-col gap-1">{children.map(renderCategory)}</ul>
        )}
      </li>
    );
  }

  if (categories.length === 0) return null;

  return (
    <ul className="flex flex-col gap-1">
      <li>
        <button
          type="button"
          aria-pressed={selectedId === undefined}
          onClick={() => onSelect(undefined)}
          className={buttonClass(selectedId === undefined)}
        >
          {tCommon('all')}
        </button>
      </li>
      {categories.map(renderCategory)}
    </ul>
  );
}
