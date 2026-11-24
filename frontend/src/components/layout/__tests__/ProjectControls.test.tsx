import { describe, expect, it, vi } from 'vite-plus/test';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TooltipProvider } from '@/components/ui/tooltip';

import { ProjectControlsView as ProjectControls } from '../ProjectControlsView';

describe('ProjectControls', () => {
  it('keeps only graph controls in the header', () => {
    render(
      <TooltipProvider>
        <ProjectControls />
      </TooltipProvider>,
    );

    expect(screen.queryByRole('button', { name: 'Rename project' })).not.toBeInTheDocument();
    expect(screen.queryByText('Main Project')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Data Graph', exact: true })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /delete/i })).not.toBeInTheDocument();
  });
  it('opens the searchable picker from a find icon and restores focus after selection or Escape', async () => {
    const user = userEvent.setup();
    const select = vi.fn();
    render(
      <TooltipProvider>
        <ProjectControls names={['Zebra', 'Alpha']} activeName="Zebra" onSelect={select} />
      </TooltipProvider>,
    );
    const find = screen.getByRole('combobox', { name: 'Find Data Block' });
    expect(find).toHaveAttribute('title', 'Find Data Block');
    expect(find).toHaveTextContent('');
    expect(screen.queryByText('Choose Data Block')).not.toBeInTheDocument();
    await user.click(find);
    const search = screen.getByRole('searchbox', { name: 'Filter options' });
    expect(search).toHaveFocus();
    await user.type(search, 'alpha');
    expect(screen.queryByRole('option', { name: 'Zebra' })).not.toBeInTheDocument();
    await user.keyboard('{Enter}');
    expect(select).toHaveBeenCalledExactlyOnceWith('Alpha');
    await waitFor(() => expect(find).toHaveFocus());
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('searchbox')).toHaveValue('');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(find).toHaveFocus());
  });
});
