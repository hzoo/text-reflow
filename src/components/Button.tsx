import type { ComponentChildren } from 'preact'

interface ButtonProps {
  active?: boolean
  onClick?: () => void
  class?: string
  disabled?: boolean
  children: ComponentChildren
}

export function Button({ active, onClick, class: className = '', disabled, children }: ButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      class={`
        h-8 px-3 rounded-full transition-all duration-150
        text-[11px] font-bold tracking-tight
        border-none cursor-pointer select-none
        ${active 
          ? 'bg-accent text-bg shadow-sm scale-[0.98]' 
          : 'bg-btn-bg hover:bg-btn-hover text-accent/80 hover:text-accent'}
        ${disabled ? 'opacity-40 cursor-default' : ''}
        ${className}
      `}
    >
      {children}
    </button>
  )
}
