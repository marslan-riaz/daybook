import { Slot } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';
import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex shrink-0 items-center justify-center gap-2 rounded-[8px] border font-medium whitespace-nowrap transition-[color,background-color,border-color,transform] duration-[120ms] active:translate-y-px cursor-pointer disabled:cursor-not-allowed disabled:opacity-55',
  {
    variants: {
      variant: {
        default: 'border-line bg-panel text-text hover:border-line-strong hover:bg-raised',
        primary: 'border-accent bg-accent text-on-accent hover:border-accent-hover hover:bg-accent-hover',
        /** The main action in a row: tinted, quieter than primary. */
        soft: 'border-transparent bg-soft text-atext hover:border-atext/40',
        ghost: 'border-transparent bg-transparent text-text hover:bg-raised',
        danger: 'border-line bg-panel text-urg hover:border-urg/40 hover:bg-urg-bg',
        selected: 'border-atext bg-soft text-atext',
      },
      size: {
        md: 'h-9 px-3.5 text-sm',
        sm: 'h-[30px] px-3 text-[13px]',
        icon: 'h-[30px] w-[30px] p-0',
      },
    },
    defaultVariants: { variant: 'default', size: 'md' },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({ className, variant, size, asChild, type, ...props }: ButtonProps) {
  const Comp = asChild ? Slot : 'button';
  return (
    <Comp
      type={asChild ? undefined : (type ?? 'button')}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
