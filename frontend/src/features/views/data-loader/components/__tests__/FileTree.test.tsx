import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useFileRevealStore } from '@/stores/fileRevealStore';
import { useFreshItemsStore } from '@/stores/freshItemsStore';
import { FileTree } from '../FileTree';

// The help icon needs the app's TooltipProvider; these tests do not cover it.
vi.mock('@/components/help/HelpIcon', () => ({ default: () => null }));

describe('FileTree project routing', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps the responsive Add action usable when no project is selected', () => {
    const onAddFile = vi.fn();
    render(
      <FileTree
        nodes={[{ type: 'file', name: 'records.csv', path: 'records.csv', size: 10 }]}
        selectedFile={null}
        loadingFiles={false}
        hasWorkspaceSelected={false}
        workspaceId={null}
        onPreviewFile={vi.fn()}
        onAddFile={onAddFile}
        onSelectFile={vi.fn()}
        onDownloadFile={vi.fn()}
        onDeleteFile={vi.fn()}
        onCreateFolderInside={vi.fn()}
        onOpenCitation={vi.fn()}
        onMoveFile={vi.fn()}
      />,
    );

    const addButton = screen.getByRole('button', { name: 'Add' });
    // With no Project open, Add holds the file until one opens (fileAddDragStore).
    expect(addButton).toBeEnabled();
    expect(addButton).toHaveAttribute('data-guidance', 'add-data-block');
    expect(addButton).toHaveAttribute(
      'title',
      'Add this file as a Data Block once you create or open a Project',
    );
    expect(screen.getByText('Add')).toHaveClass('hidden', '@min-[640px]/file-row:inline');
    expect(screen.getByTestId('file-row-records.csv').children[2]).toHaveClass(
      '@container/file-row',
      'flex-wrap',
    );
    expect(screen.getByRole('button', { name: 'Download records.csv' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete records.csv' })).toBeInTheDocument();
    const fileDetails = screen.getByTestId('file-details');
    expect(fileDetails).toHaveClass('whitespace-nowrap');
    expect(screen.getByTestId('file-details-separator')).toHaveTextContent('|');
    expect(screen.getByTestId('file-size')).toHaveTextContent('10 B');
    expect(screen.getByTestId('file-name-viewport')).not.toHaveAttribute('title');
    // The Data Loader holds the file until a Project opens.
    fireEvent.click(addButton);
    expect(onAddFile).toHaveBeenCalledWith('records.csv');
  });

  it('opens, selects and clears a folder a finished import asks to show (issue 235)', async () => {
    const tree = [
      {
        type: 'directory' as const,
        name: 'sample_data',
        path: 'sample_data',
        children: [
          {
            type: 'directory' as const,
            name: 'ADO',
            path: 'sample_data/ADO',
            children: [
              {
                type: 'file' as const,
                name: 'a.parquet',
                path: 'sample_data/ADO/a.parquet',
                size: 5,
              },
            ],
          },
        ],
      },
    ];
    render(
      <FileTree
        nodes={tree}
        selectedFile={null}
        loadingFiles={false}
        hasWorkspaceSelected
        workspaceId="workspace-1"
        onPreviewFile={vi.fn()}
        onAddFile={vi.fn()}
        onSelectFile={vi.fn()}
        onDownloadFile={vi.fn()}
        onDeleteFile={vi.fn()}
        onCreateFolderInside={vi.fn()}
        onOpenCitation={vi.fn()}
        onMoveFile={vi.fn()}
      />,
    );
    useFileRevealStore.getState().requestReveal('sample_data/ADO');

    await waitFor(() => {
      expect(screen.getByTestId('folder-row-sample_data/ADO')).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
    expect(useFileRevealStore.getState().path).toBeNull();
  });

  it('pulses a finished import and a new upload until their rows are clicked (issue 443)', async () => {
    const tree = [
      {
        type: 'directory' as const,
        name: 'sample_data',
        path: 'sample_data',
        children: [
          {
            type: 'directory' as const,
            name: 'ADO',
            path: 'sample_data/ADO',
            children: [
              {
                type: 'file' as const,
                name: 'a.parquet',
                path: 'sample_data/ADO/a.parquet',
                size: 5,
              },
            ],
          },
        ],
      },
      { type: 'file' as const, name: 'notes.csv', path: 'notes.csv', size: 3 },
    ];
    render(
      <FileTree
        nodes={tree}
        selectedFile={null}
        loadingFiles={false}
        hasWorkspaceSelected
        workspaceId="workspace-1"
        onPreviewFile={vi.fn()}
        onAddFile={vi.fn()}
        onSelectFile={vi.fn()}
        onDownloadFile={vi.fn()}
        onDeleteFile={vi.fn()}
        onCreateFolderInside={vi.fn()}
        onOpenCitation={vi.fn()}
        onMoveFile={vi.fn()}
      />,
    );
    const store = useFreshItemsStore.getState();
    store.importStarted('import-1');
    store.importSucceeded('import-1', 'sample_data/ADO');
    store.markPaths(['notes.csv']);

    const folder = await screen.findByTestId('folder-row-sample_data/ADO');
    await waitFor(() => {
      expect(folder).toHaveAttribute('data-fresh-item', 'true');
    });
    const file = screen.getByTestId('file-row-notes.csv');
    expect(file).toHaveAttribute('data-fresh-item', 'true');
    await waitFor(() => {
      expect(useFreshItemsStore.getState().scrollRequest).toBeNull();
    });

    fireEvent.pointerDown(folder);
    expect(folder).not.toHaveAttribute('data-fresh-item');
    expect(file).toHaveAttribute('data-fresh-item', 'true');
    fireEvent.pointerDown(within(file).getByRole('button', { name: 'Preview' }));
    expect(screen.getByTestId('file-row-notes.csv')).not.toHaveAttribute('data-fresh-item');
  });

  it('adds a whole folder as one Data Block', () => {
    const onAddFile = vi.fn();
    const folder = {
      type: 'directory' as const,
      name: 'speeches',
      path: 'speeches',
      children: [{ type: 'file' as const, name: 'a.txt', path: 'speeches/a.txt', size: 5 }],
    };
    const props = {
      nodes: [folder],
      selectedFile: null,
      loadingFiles: false,
      onPreviewFile: vi.fn(),
      onAddFile,
      onSelectFile: vi.fn(),
      onDownloadFile: vi.fn(),
      onDeleteFile: vi.fn(),
      onCreateFolderInside: vi.fn(),
      onOpenCitation: vi.fn(),
      onMoveFile: vi.fn(),
    };
    const { rerender } = render(
      <FileTree {...props} hasWorkspaceSelected={false} workspaceId={null} />,
    );
    expect(
      screen.getByRole('button', { name: 'Add folder speeches as a Data Block' }),
    ).toBeEnabled();

    rerender(<FileTree {...props} hasWorkspaceSelected workspaceId="workspace-1" />);
    fireEvent.click(screen.getByRole('button', { name: 'Add folder speeches as a Data Block' }));
    expect(onAddFile).toHaveBeenCalledWith('speeches', true);
  });

  it('fades an overflowing file name and exposes its full value on hover', async () => {
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(240);
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(120);
    const longName = 'a-very-long-file-name-that-does-not-fit.csv';

    render(
      <FileTree
        nodes={[{ type: 'file', name: longName, path: longName, size: 1024 }]}
        selectedFile={null}
        loadingFiles={false}
        hasWorkspaceSelected
        workspaceId="workspace-1"
        onPreviewFile={vi.fn()}
        onAddFile={vi.fn()}
        onSelectFile={vi.fn()}
        onDownloadFile={vi.fn()}
        onDeleteFile={vi.fn()}
        onCreateFolderInside={vi.fn()}
        onOpenCitation={vi.fn()}
        onMoveFile={vi.fn()}
      />,
    );

    const fileNameViewport = screen.getByTestId('file-name-viewport');
    await waitFor(() => expect(fileNameViewport).toHaveAttribute('title', longName));
    expect(fileNameViewport).toHaveStyle({
      maskImage: 'linear-gradient(to right, black calc(100% - 2rem), transparent)',
    });
    expect(fileNameViewport).toHaveClass('overflow-hidden', 'whitespace-nowrap');
  });

  it('exposes enabled Add actions as guidance anchors when a project is selected', () => {
    render(
      <FileTree
        nodes={[{ type: 'file', name: 'records.csv', path: 'records.csv', size: 10 }]}
        selectedFile={null}
        loadingFiles={false}
        hasWorkspaceSelected
        workspaceId="workspace-1"
        onPreviewFile={vi.fn()}
        onAddFile={vi.fn()}
        onSelectFile={vi.fn()}
        onDownloadFile={vi.fn()}
        onDeleteFile={vi.fn()}
        onCreateFolderInside={vi.fn()}
        onOpenCitation={vi.fn()}
        onMoveFile={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Add' })).toHaveAttribute(
      'data-guidance',
      'add-data-block',
    );
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
  });

  it('requires confirmation before deleting a file', () => {
    const onDeleteFile = vi.fn();
    render(
      <FileTree
        nodes={[{ type: 'file', name: 'records.csv', path: 'uploads/records.csv', size: 10 }]}
        selectedFile={null}
        loadingFiles={false}
        hasWorkspaceSelected
        workspaceId="workspace-1"
        onPreviewFile={vi.fn()}
        onAddFile={vi.fn()}
        onSelectFile={vi.fn()}
        onDownloadFile={vi.fn()}
        onDeleteFile={onDeleteFile}
        onCreateFolderInside={vi.fn()}
        onOpenCitation={vi.fn()}
        onMoveFile={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete records.csv' }));

    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Delete “records.csv”?' })).toBeInTheDocument();
    expect(onDeleteFile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
    expect(onDeleteFile).not.toHaveBeenCalled();
  });

  it('confirms deletion of a folder and its contents', () => {
    const onDeleteFile = vi.fn();
    render(
      <FileTree
        nodes={[
          {
            type: 'directory',
            name: 'archive',
            path: 'uploads/archive',
            loadable: false,
            children: [
              {
                type: 'file',
                name: 'records.csv',
                path: 'uploads/archive/records.csv',
                size: 10,
                loadable: true,
              },
            ],
          },
        ]}
        selectedFile={null}
        loadingFiles={false}
        hasWorkspaceSelected
        workspaceId="workspace-1"
        onPreviewFile={vi.fn()}
        onAddFile={vi.fn()}
        onSelectFile={vi.fn()}
        onDownloadFile={vi.fn()}
        onDeleteFile={onDeleteFile}
        onCreateFolderInside={vi.fn()}
        onOpenCitation={vi.fn()}
        onMoveFile={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete folder archive' }));

    expect(screen.getByText(/everything inside it/)).toBeInTheDocument();
    expect(onDeleteFile).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Delete folder' }));

    expect(onDeleteFile).toHaveBeenCalledOnce();
    expect(onDeleteFile).toHaveBeenCalledWith('uploads/archive');
  });
});
