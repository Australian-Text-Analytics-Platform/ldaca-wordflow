import { useQuery } from '@tanstack/react-query';
import { useServer } from '@/features/server/context';
import { getTasks } from './tasksApi';
import { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import HelpIcon from '@/components/help/HelpIcon';
import { FileImport, type IncomingFiles } from './FileImport';
import NativeSampleImport from './NativeSampleImport';
import NativeLdacaImport from './NativeLdacaImport';
import { useProjectFileDrop } from './useProjectFileDrop';

export function DataLoaderWorkspace({
  base,
  active,
  onActivate,
}: {
  base: string;
  active: boolean;
  onActivate: () => void;
}) {
  const server = useServer();
  const taskState = useQuery({
    queryKey: ['native', base, 'tasks'],
    queryFn: ({ signal }) => getTasks(base, signal),
    enabled: false,
    meta: { reportError: false },
  });
  const tasks = taskState.data?.tasks ?? [];
  const [source, setSource] = useState('local');
  const [dropped, setDropped] = useState<IncomingFiles | null>(null);
  useProjectFileDrop(
    (paths) => {
      setSource('local');
      setDropped({ paths });
      onActivate();
    },
    server
      ? (files, entries = []) => {
          setSource('local');
          setDropped({ files, entries });
          onActivate();
        }
      : undefined,
  );
  return (
    <section
      className="drop-guide relative data-[file-hover=true]:outline-2 data-[file-hover=true]:outline-focus data-[file-hover=true]:-outline-offset-2 @container/data-loader flex h-full min-h-0 min-w-0 flex-col gap-3"
      aria-label="Data Loader"
      data-project-file-drop="loader"
      data-file-drop-guide="Drop files to import"
    >
      <header className="flex shrink-0 items-center justify-between gap-2">
        <h1 className="text-heading-2 font-semibold">Data Loader</h1>
        <HelpIcon targetKey="data-loader.tab" label="Data Loader help" />
      </header>
      <Tabs value={source} onValueChange={setSource} className="min-h-0 flex-1 gap-4">
        <TabsList data-guidance-stage="setup" aria-label="Data sources" className="shrink-0">
          <TabsTrigger value="local">Files</TabsTrigger>
          <TabsTrigger value="samples">Samples</TabsTrigger>
          <TabsTrigger value="ldaca">LDaCA</TabsTrigger>
        </TabsList>
        <TabsContent
          value="local"
          hidden={source !== 'local'}
          forceMount
          className="flex min-h-0 flex-col data-[state=inactive]:hidden"
        >
          <FileImport
            base={base}
            active={active && source === 'local'}
            tasks={tasks}
            dropped={dropped}
            onDropHandled={() => setDropped(null)}
          />
        </TabsContent>
        <TabsContent
          value="samples"
          hidden={source !== 'samples'}
          forceMount
          className="flex min-h-0 flex-col data-[state=inactive]:hidden"
        >
          <NativeSampleImport base={base} tasks={tasks} active={active && source === 'samples'} />
        </TabsContent>
        <TabsContent
          value="ldaca"
          hidden={source !== 'ldaca'}
          forceMount
          className="flex min-h-0 flex-col data-[state=inactive]:hidden"
        >
          <NativeLdacaImport base={base} tasks={tasks} active={active && source === 'ldaca'} />
        </TabsContent>
      </Tabs>
    </section>
  );
}
