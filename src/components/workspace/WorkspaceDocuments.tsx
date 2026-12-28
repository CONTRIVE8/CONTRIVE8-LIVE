import type { useWorkspaceDetail } from "@/hooks/useIdeaWorkspace";
type WorkspaceData = ReturnType<typeof useWorkspaceDetail>;
import { useRef, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Upload, FileText, Trash2, ExternalLink, Loader2 } from "lucide-react";
import { UseMutationResult } from "@tanstack/react-query";

interface Props {
  documents: WorkspaceData["documents"];
  uploadDocument: UseMutationResult<void, Error, File>;
  deleteDocument: UseMutationResult<void, Error, { id: string; storage_path?: string | null; file_url?: string | null }>;
  /** short-lived signed link: the files live in a private bucket */
  signedDocumentUrl: (doc: { storage_path?: string | null; file_url?: string | null }) => Promise<string>;
  canEdit?: boolean;
  currentUserId?: string;
  isAdmin?: boolean;
  nameOf?: (userId: string | null | undefined) => string | null;
}

export function WorkspaceDocuments({ documents, uploadDocument, deleteDocument, signedDocumentUrl, canEdit = true, currentUserId, isAdmin = false, nameOf }: Props) {
  const fileRef = useRef<HTMLInputElement>(null);
  const { toast } = useToast();
  const [opening, setOpening] = useState<string | null>(null);

  const open = async (doc: WorkspaceData["documents"][number]) => {
    setOpening(doc.id);
    try { window.open(await signedDocumentUrl(doc), "_blank", "noopener,noreferrer"); }
    catch (e) { toast({ title: "Couldn't open the document", description: (e as Error).message, variant: "destructive" }); }
    finally { setOpening(null); }
  };

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) uploadDocument.mutate(file);
    if (fileRef.current) fileRef.current.value = "";
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="space-y-6">
      <Card className="bg-card/80 border-border/50">
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle className="text-lg flex items-center gap-2">
            <FileText className="h-5 w-5 text-primary" />
            Document Vault
          </CardTitle>
          {canEdit && <div>
            <input ref={fileRef} type="file" className="hidden" onChange={handleUpload} />
            <Button onClick={() => fileRef.current?.click()} disabled={uploadDocument.isPending}>
              {uploadDocument.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin mr-2" />
              ) : (
                <Upload className="h-4 w-4 mr-2" />
              )}
              Upload
            </Button>
          </div>}
        </CardHeader>
        <CardContent>
          {documents.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <FileText className="h-12 w-12 mx-auto mb-3 opacity-30" />
              <p>No documents yet. Upload PDFs, notes, or research files.</p>
            </div>
          ) : (
            <div className="space-y-2">
              {documents.map((doc) => (
                <div key={doc.id} className="flex items-center gap-3 p-3 rounded-lg bg-secondary/30 hover:bg-secondary/50 transition-colors">
                  <FileText className="h-5 w-5 text-primary shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{doc.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {doc.file_size ? formatSize(doc.file_size) : "Unknown size"}{nameOf?.(doc.user_id) ? ` · added by ${nameOf(doc.user_id)}` : ""}
                    </p>
                  </div>
                  <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={`Open ${doc.name}`} disabled={opening === doc.id} onClick={() => open(doc)}>
                    {opening === doc.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <ExternalLink className="h-4 w-4" />}
                  </Button>
                  {canEdit && (doc.user_id === currentUserId || isAdmin) && (
                    <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-destructive" aria-label={`Delete ${doc.name}`}
                      onClick={() => deleteDocument.mutate({ id: doc.id, storage_path: doc.storage_path, file_url: doc.file_url })}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
