/*
 * Copyright (c) 2025-2026 Chaos Cascade
 * Created by: Ren & Lumen (Gemini)
 *
 * 🧬 Known Genetic Variants — Manage → Genetics (/genetics).
 * Two separate drawers: "My Known Variants" and "Family Known Variants".
 * Strictly on-device, encrypted with the user's PIN, and OFF doctor/attorney
 * printouts by default because US GINA protections do not cover life,
 * disability, or long-term care insurance.
 */

"use client"

import React, { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import AppCanvas from "@/components/app-canvas"
import { Card, CardContent } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { EditEntryButton, DeleteEntryButton } from "@/components/ui/entry-actions"
import { TagInput } from "@/components/tag-input"
import { useDailyData, CATEGORIES, formatDateForStorage, getCurrentTimestamp } from "@/lib/database"
import { getDB } from "@/lib/database/dexie-db"
import { isDemoSandbox } from "@/lib/pwa-mode"
import { useToast } from "@/hooks/use-toast"
import { MCP_DATA_CHANGED_EVENT } from "@/lib/mcp-bridge"
import { ArrowLeft, Dna, Edit, Plus, ShieldAlert, Trash2, Users, AlertTriangle } from "lucide-react"
import {
  MY_VARIANTS_SUBCATEGORY,
  FAMILY_VARIANTS_SUBCATEGORY,
  ZYGOSITY_OPTIONS,
  PARENT_ORIGIN_OPTIONS,
  CLASSIFICATION_OPTIONS,
  CLASSIFIED_BY_OPTIONS,
  EVIDENCE_OPTIONS,
  INHERITANCE_OPTIONS,
  RELATIONSHIP_OPTIONS,
  COMMON_PATHWAYS,
  normalizeGeneSymbol,
  parseVariantPaste,
  labelFor,
  validateVariantDraft,
  formatEvidenceSummary,
  isClassificationStale,
  type GeneticVariantEntry,
  type VariantScope,
  type VariantZygosity,
  type ParentOfOrigin,
  type VariantClassification,
  type ClassificationSource,
  type EvidenceType,
  type InheritanceMode,
  type FamilyRelationship,
  type FamilyTestingStatus,
} from "@/lib/genetics/variant-types"

function classificationTone(cls: VariantClassification | undefined): string {
  if (cls === "pathogenic" || cls === "likely-pathogenic") return "bg-destructive/15 text-destructive border-destructive/30"
  if (cls === "vus" || cls === "risk-factor") return "bg-warning/15 text-warning border-warning/30"
  if (cls === "benign" || cls === "likely-benign") return "bg-success/15 text-success border-success/30"
  return "bg-muted text-muted-foreground border-border"
}

export default function GeneticsPage() {
  const { saveData, getAllCategoryData } = useDailyData()
  const { toast } = useToast()

  const [activeTab, setActiveTab] = useState<VariantScope>("self")
  const [myVariants, setMyVariants] = useState<GeneticVariantEntry[]>([])
  const [familyVariants, setFamilyVariants] = useState<GeneticVariantEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState("")
  const [prefilledFromSearch, setPrefilledFromSearch] = useState(false)

  // Modal state
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<GeneticVariantEntry | null>(null)
  const [scope, setScope] = useState<VariantScope>("self")
  const [gene, setGene] = useState("")
  const [variantText, setVariantText] = useState("")
  const [zygosity, setZygosity] = useState<VariantZygosity>("unknown")
  const [vafPct, setVafPct] = useState("")
  const [parentOfOrigin, setParentOfOrigin] = useState<ParentOfOrigin>("unknown")
  const [classification, setClassification] = useState<VariantClassification>("unclassified")
  const [classifiedBy, setClassifiedBy] = useState<ClassificationSource>("unknown")
  const [classificationDate, setClassificationDate] = useState("")
  const [sourceOrPlatform, setSourceOrPlatform] = useState("")
  const [evidenceTypes, setEvidenceTypes] = useState<EvidenceType[]>([])
  const [wgsRuns, setWgsRuns] = useState("")
  const [wgsDepth, setWgsDepth] = useState("")
  const [evidenceNotes, setEvidenceNotes] = useState("")
  const [inheritanceMode, setInheritanceMode] = useState<InheritanceMode>("unknown")
  const [pathways, setPathways] = useState<string[]>([])
  const [associatedSymptoms, setAssociatedSymptoms] = useState<string[]>([])
  const [relationship, setRelationship] = useState<FamilyRelationship>("sibling")
  const [relationshipNote, setRelationshipNote] = useState("")
  const [familyTested, setFamilyTested] = useState<FamilyTestingStatus>("tested")
  const [familySharesSymptoms, setFamilySharesSymptoms] = useState(false)
  const [notes, setNotes] = useState("")
  const [formErrors, setFormErrors] = useState<string[]>([])

  const loadAll = async () => {
    setLoading(true)
    try {
      const rows = await getAllCategoryData(CATEGORIES.USER)
      const mine: GeneticVariantEntry[] = []
      const fam: GeneticVariantEntry[] = []
      for (const r of rows as any[]) {
        if (r.metadata?.deleted_at) continue
        if (r.subcategory?.startsWith(`${MY_VARIANTS_SUBCATEGORY}-`)) {
          const parsed = typeof r.content === "string" ? JSON.parse(r.content) : r.content
          if (parsed?.id) mine.push(parsed as GeneticVariantEntry)
        } else if (r.subcategory?.startsWith(`${FAMILY_VARIANTS_SUBCATEGORY}-`)) {
          const parsed = typeof r.content === "string" ? JSON.parse(r.content) : r.content
          if (parsed?.id) fam.push(parsed as GeneticVariantEntry)
        }
      }
      mine.sort((a, b) => a.gene.localeCompare(b.gene))
      fam.sort((a, b) => a.gene.localeCompare(b.gene))
      setMyVariants(mine)
      setFamilyVariants(fam)
    } catch (err) {
      console.error("Failed to load genetic variants:", err)
      toast({ title: "Loading error", description: "Could not load genetic variants.", variant: "destructive" })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadAll()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const onMcpChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ category?: string; subcategory?: string }>)?.detail
      if (!detail || detail.category === CATEGORIES.USER) {
        void loadAll()
      }
    }
    window.addEventListener(MCP_DATA_CHANGED_EVENT, onMcpChange)
    return () => window.removeEventListener(MCP_DATA_CHANGED_EVENT, onMcpChange)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const openNew = (targetScope: VariantScope) => {
    const pasted = parseVariantPaste(searchQuery)
    setEditing(null)
    setScope(targetScope)
    setGene(pasted.gene)
    setVariantText(pasted.variantText)
    setPrefilledFromSearch(Boolean(searchQuery.trim()))
    setZygosity("unknown")
    setVafPct("")
    setParentOfOrigin("unknown")
    setClassification("unclassified")
    setClassifiedBy("unknown")
    setClassificationDate("")
    setSourceOrPlatform("")
    setEvidenceTypes([])
    setWgsRuns("")
    setWgsDepth("")
    setEvidenceNotes("")
    setInheritanceMode("unknown")
    setPathways([])
    setAssociatedSymptoms([])
    setRelationship("sibling")
    setRelationshipNote("")
    setFamilyTested("tested")
    setFamilySharesSymptoms(false)
    setNotes("")
    setFormErrors([])
    setModalOpen(true)
  }

  const openEdit = (entry: GeneticVariantEntry) => {
    setPrefilledFromSearch(false)
    setEditing(entry)
    setScope(entry.scope)
    setGene(entry.gene)
    setVariantText(entry.variantText ?? "")
    setZygosity(entry.zygosity ?? "unknown")
    setVafPct(entry.vafOrHeteroplasmyPct !== undefined ? String(entry.vafOrHeteroplasmyPct) : "")
    setParentOfOrigin(entry.parentOfOrigin ?? "unknown")
    setClassification(entry.classification ?? "unclassified")
    setClassifiedBy(entry.classifiedBy ?? "unknown")
    setClassificationDate(entry.classificationDate ?? "")
    setSourceOrPlatform(entry.sourceOrPlatform ?? "")
    setEvidenceTypes(entry.evidenceTypes ?? [])
    setWgsRuns(entry.wgsRuns !== undefined ? String(entry.wgsRuns) : "")
    setWgsDepth(entry.wgsDepth ?? "")
    setEvidenceNotes(entry.evidenceNotes ?? "")
    setInheritanceMode(entry.inheritanceMode ?? "unknown")
    setPathways(entry.pathways ?? [])
    setAssociatedSymptoms(entry.associatedSymptoms ?? [])
    setRelationship(entry.relationship ?? "sibling")
    setRelationshipNote(entry.relationshipNote ?? "")
    setFamilyTested(entry.familyTested ?? "tested")
    setFamilySharesSymptoms(Boolean(entry.familySharesSymptoms))
    setNotes(entry.notes ?? "")
    setFormErrors([])
    setModalOpen(true)
  }

  const toggleEvidence = (ev: EvidenceType) => {
    setEvidenceTypes(prev => (prev.includes(ev) ? prev.filter(x => x !== ev) : [...prev, ev]))
  }

  const togglePathway = (p: string) => {
    setPathways(prev => (prev.includes(p) ? prev.filter(x => x !== p) : [...prev, p]))
  }

  const handleSave = async () => {
    const parsedVaf = vafPct.trim() === "" ? undefined : Number(vafPct)
    const parsedRuns = wgsRuns.trim() === "" ? undefined : Number(wgsRuns)
    const draft: Partial<GeneticVariantEntry> = {
      scope,
      gene: normalizeGeneSymbol(gene),
      variantText: variantText.trim() || undefined,
      zygosity: zygosity !== "unknown" ? zygosity : undefined,
      vafOrHeteroplasmyPct: parsedVaf,
      parentOfOrigin: parentOfOrigin !== "unknown" ? parentOfOrigin : undefined,
      classification: classification !== "unclassified" ? classification : undefined,
      classifiedBy: classifiedBy !== "unknown" ? classifiedBy : undefined,
      classificationDate: classificationDate.trim() || undefined,
      sourceOrPlatform: sourceOrPlatform.trim() || undefined,
      evidenceTypes: evidenceTypes.length > 0 ? evidenceTypes : undefined,
      wgsRuns: evidenceTypes.includes("wgs") ? parsedRuns : undefined,
      wgsDepth: evidenceTypes.includes("wgs") && wgsDepth.trim() ? wgsDepth.trim() : undefined,
      evidenceNotes: evidenceNotes.trim() || undefined,
      inheritanceMode: inheritanceMode !== "unknown" ? inheritanceMode : undefined,
      pathways: pathways.length > 0 ? pathways : undefined,
      associatedSymptoms: associatedSymptoms.length > 0 ? associatedSymptoms : undefined,
      ...(scope === "family"
        ? {
            relationship,
            relationshipNote: relationshipNote.trim() || undefined,
            familyTested,
            familySharesSymptoms: familySharesSymptoms || undefined,
          }
        : {}),
      notes: notes.trim() || undefined,
    }

    const errors = validateVariantDraft(draft)
    if (errors.length > 0) {
      setFormErrors(errors)
      return
    }

    const now = getCurrentTimestamp()
    const id = editing?.id ?? `var-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
    const fullEntry: GeneticVariantEntry = {
      ...(draft as Omit<GeneticVariantEntry, "id" | "createdAt" | "updatedAt">),
      id,
      createdAt: editing?.createdAt ?? now,
      updatedAt: now,
    }
    const prefix = scope === "self" ? MY_VARIANTS_SUBCATEGORY : FAMILY_VARIANTS_SUBCATEGORY
    const rowSubcategory = `${prefix}-${id}`
    const rowTags = ["genetics", fullEntry.gene.toLowerCase()]

    try {
      if (editing && !isDemoSandbox()) { // the demo never keeps a visitor's changes (saveData below knows that; this direct path has to be told)
        // Update IN PLACE by subcategory (date-agnostic, like CHA-273 meds), so editing a variant
        // saved under a different shelf date can never spawn a duplicate copy.
        const database = getDB()
        const existingRows = (await database.daily_data
          .where("subcategory")
          .equals(rowSubcategory)
          .toArray())
          .filter(r => r.category === CATEGORIES.USER && !r.metadata?.deleted_at)
        if (existingRows.length > 0) {
          existingRows.sort((a, b) =>
            String(a.metadata?.created_at || "").localeCompare(String(b.metadata?.created_at || "")) ||
            (a.id ?? 0) - (b.id ?? 0),
          )
          const [canonical, ...dupes] = existingRows
          await database.daily_data.update(canonical.id!, {
            content: fullEntry,
            tags: rowTags,
            metadata: {
              ...(canonical.metadata ?? {}),
              created_at: canonical.metadata?.created_at ?? now,
              updated_at: now,
              user_id: canonical.metadata?.user_id ?? "default-user",
              version: (canonical.metadata?.version ?? 1) + 1,
            },
          })
          for (const dupe of dupes) {
            if (dupe.id != null) {
              await database.daily_data.update(dupe.id, {
                metadata: {
                  ...(dupe.metadata ?? {}),
                  created_at: dupe.metadata?.created_at ?? now,
                  updated_at: now,
                  deleted_at: now,
                  version: (dupe.metadata?.version ?? 1) + 1,
                },
              })
            }
          }
        } else {
          const storageDate = editing.createdAt
            ? formatDateForStorage(new Date(editing.createdAt))
            : formatDateForStorage(new Date())
          await saveData(storageDate, CATEGORIES.USER, rowSubcategory, fullEntry, rowTags)
        }
      } else {
        await saveData(formatDateForStorage(new Date()), CATEGORIES.USER, rowSubcategory, fullEntry, rowTags)
      }
      setModalOpen(false)
      setEditing(null)
      if (prefilledFromSearch && !editing) {
        setSearchQuery("")
      }
      setPrefilledFromSearch(false)
      await loadAll()
      toast({
        title: editing ? "Variant updated" : "Variant saved",
        description: `${fullEntry.gene}${fullEntry.variantText ? ` ${fullEntry.variantText}` : ""} saved locally.`,
      })
    } catch (err) {
      console.error("Failed to save genetic variant:", err)
      toast({ title: "Save error", description: "Could not save variant.", variant: "destructive" })
    }
  }

  const handleDelete = async (entry: GeneticVariantEntry) => {
    const prefix = entry.scope === "self" ? MY_VARIANTS_SUBCATEGORY : FAMILY_VARIANTS_SUBCATEGORY
    try {
      const database = getDB()
      // Soft-delete EVERY copy matching this variant's subcategory so no duplicate can linger.
      const records = await database.daily_data
        .where("subcategory")
        .equals(`${prefix}-${entry.id}`)
        .toArray()
      const delNow = getCurrentTimestamp()
      for (const record of records) {
        if (record.category === CATEGORIES.USER && record.id != null && !record.metadata?.deleted_at) {
          await database.daily_data.update(record.id, {
            metadata: {
              ...(record.metadata ?? {}),
              created_at: record.metadata?.created_at ?? delNow,
              updated_at: delNow,
              deleted_at: delNow,
              version: (record.metadata?.version ?? 1) + 1,
            },
          })
        }
      }
      await loadAll()
      toast({
        title: "Variant removed",
        description: `${entry.gene} removed from ${entry.scope === "self" ? "My Known Variants" : "Family Known Variants"}.`,
      })
    } catch (err) {
      console.error("Failed to delete variant:", err)
      toast({ title: "Delete error", description: "Could not remove variant.", variant: "destructive" })
    }
  }

  const filterList = (list: GeneticVariantEntry[]) => {
    const q = searchQuery.trim().toLowerCase()
    if (!q) return list
    return list.filter(v =>
      v.gene.toLowerCase().includes(q) ||
      (v.variantText && v.variantText.toLowerCase().includes(q)) ||
      `${v.gene} ${v.variantText || ""}`.toLowerCase().includes(q) ||
      (v.sourceOrPlatform && v.sourceOrPlatform.toLowerCase().includes(q)) ||
      (v.pathways || []).some(p => p.toLowerCase().includes(q)) ||
      (v.associatedSymptoms || []).some(s => s.toLowerCase().includes(q)) ||
      (v.notes && v.notes.toLowerCase().includes(q))
    )
  }

  const filteredMine = useMemo(() => filterList(myVariants), [myVariants, searchQuery])
  const filteredFamily = useMemo(() => filterList(familyVariants), [familyVariants, searchQuery])

  const renderVariantCard = (v: GeneticVariantEntry) => {
    const clsInfo = v.classification ? CLASSIFICATION_OPTIONS.find(c => c.value === v.classification) : undefined
    const byInfo = v.classifiedBy && v.classifiedBy !== "unknown"
      ? CLASSIFIED_BY_OPTIONS.find(c => c.value === v.classifiedBy)
      : undefined
    const inhInfo = v.inheritanceMode && v.inheritanceMode !== "unknown"
      ? INHERITANCE_OPTIONS.find(x => x.value === v.inheritanceMode)
      : undefined
    const evidenceLine = formatEvidenceSummary(v)
    const staleVus = isClassificationStale(v.classification, v.classificationDate)
    const entryLabel = v.variantText ? `${v.gene} ${v.variantText}` : v.gene

    return (
      <Card key={v.id} className="border-border">
        <CardContent className="pt-4 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-base font-bold font-mono tracking-tight">{v.gene}</span>
                {v.variantText && (
                  <code className="text-xs px-1.5 py-0.5 rounded bg-muted text-foreground break-all">
                    {v.variantText}
                  </code>
                )}
                {v.scope === "family" && v.relationship && (
                  <Badge variant="secondary">
                    {labelFor(RELATIONSHIP_OPTIONS, v.relationship)}
                    {v.relationshipNote ? ` (${v.relationshipNote})` : ""}
                  </Badge>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-wrap">
                {clsInfo && v.classification !== "unclassified" && (
                  <Badge variant="outline" className={classificationTone(v.classification)}>
                    {clsInfo.short}
                    {byInfo?.short ? ` · ${byInfo.short}` : ""}
                    {v.classificationDate ? ` · ${v.classificationDate}` : ""}
                  </Badge>
                )}
                {v.zygosity && v.zygosity !== "unknown" && (
                  <Badge variant="outline">
                    {labelFor(ZYGOSITY_OPTIONS, v.zygosity)}
                  </Badge>
                )}
                {v.vafOrHeteroplasmyPct !== undefined && (
                  <Badge variant="outline">{v.vafOrHeteroplasmyPct}% VAF/heteroplasmy</Badge>
                )}
                {inhInfo && (
                  <Badge variant="outline">{inhInfo.short}</Badge>
                )}
                {v.scope === "family" && v.familyTested && v.familyTested !== "unknown" && (
                  <Badge variant="outline">{v.familyTested === "tested" ? "Sequenced / tested" : "Inferred"}</Badge>
                )}
                {v.scope === "family" && v.familySharesSymptoms && (
                  <Badge variant="outline">Shares related symptoms</Badge>
                )}
              </div>
            </div>
            <div className="flex gap-1 shrink-0">
              <EditEntryButton what={entryLabel} variant="ghost" size="sm" onClick={() => openEdit(v)}>
                <Edit className="h-4 w-4" />
              </EditEntryButton>
              <DeleteEntryButton what={entryLabel} variant="ghost" size="sm" onClick={() => handleDelete(v)}>
                <Trash2 className="h-4 w-4" />
              </DeleteEntryButton>
            </div>
          </div>

          {evidenceLine && (
            <p className="text-xs text-foreground/90 bg-muted/40 border border-border rounded px-2.5 py-1.5">
              <strong>How we know:</strong> {evidenceLine}
            </p>
          )}

          {staleVus && (
            <div className="flex items-center gap-1.5 text-xs text-warning bg-warning/10 border border-warning/30 rounded px-2.5 py-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>
                Classified {v.classificationDate} (over 2 years ago) — worth checking ClinVar or updated literature for reclassification.
              </span>
            </div>
          )}

          <div className="text-xs text-muted-foreground space-y-1">
            {v.parentOfOrigin && v.parentOfOrigin !== "unknown" && (
              <div><strong>Origin:</strong> {labelFor(PARENT_ORIGIN_OPTIONS, v.parentOfOrigin)}</div>
            )}
            {v.sourceOrPlatform && <div><strong>Where it came from:</strong> {v.sourceOrPlatform}</div>}
            {v.evidenceNotes && <div><strong>Evidence notes:</strong> {v.evidenceNotes}</div>}
            {v.notes && <div className="text-foreground/90 pt-0.5">{v.notes}</div>}
          </div>

          {((v.pathways && v.pathways.length > 0) || (v.associatedSymptoms && v.associatedSymptoms.length > 0)) && (
            <div className="flex flex-wrap gap-1 pt-1">
              {(v.pathways || []).map(p => (
                <Badge key={`p-${p}`} variant="secondary" className="text-xs">{p}</Badge>
              ))}
              {(v.associatedSymptoms || []).map(s => (
                <Badge key={`s-${s}`} variant="outline" className="text-xs">{s}</Badge>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    )
  }

  return (
    <AppCanvas currentPage="work-life">
      <div className="max-w-4xl mx-auto space-y-6">
        <header className="text-center space-y-2">
          <div className="flex items-center justify-center gap-2">
            <Dna className="h-7 w-7 text-primary" aria-hidden="true" />
            <h1 className="text-2xl font-bold text-foreground">Known Genetic Variants</h1>
          </div>
          <p className="text-muted-foreground">
            Your own findings and family findings in separate drawers — whole genomes, clinical panels, read checks, and family segregation all recorded honestly.
          </p>
        </header>

        {/* Privacy & GINA Insurance Safety Notice */}
        <Card className="border-warning/40 bg-warning/5">
          <CardContent className="py-3.5 flex items-start gap-3 text-xs text-muted-foreground">
            <ShieldAlert className="h-4 w-4 text-warning shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1">
              <p className="text-foreground font-medium">
                On-device only · Off printouts by default
              </p>
              <p>
                Genetic records stay encrypted on your device and are <strong>never</strong> included on doctor or attorney printouts unless you explicitly turn them on. In the US, GINA does not cover life, disability, or long-term care insurance. Family variants belong to someone else&apos;s DNA — we ask for a relationship, never a name.
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Search / Paste + Add */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[200px]">
            <Label htmlFor="variants-search" className="sr-only">Search saved variants or paste a variant to add</Label>
            <Input
              id="variants-search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search saved variants, or paste a gene / variant to add..."
            />
          </div>
          <Button onClick={() => openNew(activeTab)}>
            <Plus className="h-4 w-4 mr-1.5" aria-hidden="true" />
            Add {activeTab === "self" ? "My Variant" : "Family Variant"}
          </Button>
        </div>

        <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as VariantScope)}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="self" className="flex items-center gap-1.5">
              <Dna className="h-4 w-4" aria-hidden="true" />
              My Known Variants ({myVariants.length})
            </TabsTrigger>
            <TabsTrigger value="family" className="flex items-center gap-1.5">
              <Users className="h-4 w-4" aria-hidden="true" />
              Family Known Variants ({familyVariants.length})
            </TabsTrigger>
          </TabsList>

          <TabsContent value="self" className="space-y-3 mt-4">
            {loading ? (
              <Card><CardContent className="py-8 text-center text-muted-foreground">Loading…</CardContent></Card>
            ) : filteredMine.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center space-y-2 text-muted-foreground">
                  <Dna className="h-8 w-8 mx-auto opacity-50" aria-hidden="true" />
                  <p className="font-medium text-foreground">
                    {myVariants.length === 0 ? "No personal variants logged yet" : "No matching personal variants"}
                  </p>
                  <p className="text-sm">
                    Only the gene name is required. Add whatever else you know — whole genome runs, IGV checks, copy count, classification, or family segregation.
                  </p>
                </CardContent>
              </Card>
            ) : (
              filteredMine.map(renderVariantCard)
            )}
          </TabsContent>

          <TabsContent value="family" className="space-y-3 mt-4">
            {loading ? (
              <Card><CardContent className="py-8 text-center text-muted-foreground">Loading…</CardContent></Card>
            ) : filteredFamily.length === 0 ? (
              <Card>
                <CardContent className="py-8 text-center space-y-2 text-muted-foreground">
                  <Users className="h-8 w-8 mx-auto opacity-50" aria-hidden="true" />
                  <p className="font-medium text-foreground">
                    {familyVariants.length === 0 ? "No family variants logged yet" : "No matching family variants"}
                  </p>
                  <p className="text-sm">
                    Keep relatives&apos; findings separate from your own DNA using a relationship label (no names needed).
                  </p>
                </CardContent>
              </Card>
            ) : (
              filteredFamily.map(renderVariantCard)
            )}
          </TabsContent>
        </Tabs>

        <div className="flex justify-center pt-2">
          <Button variant="outline" asChild>
            <Link href="/manage">
              <ArrowLeft className="h-4 w-4 mr-2" aria-hidden="true" />
              Back to Manage
            </Link>
          </Button>
        </div>
      </div>

      {/* Add / Edit Variant Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-lg max-h-[90dvh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Dna className="h-5 w-5 text-primary" aria-hidden="true" />
              {editing ? "Edit" : "Add"} {scope === "self" ? "My Known Variant" : "Family Known Variant"}
            </DialogTitle>
            <DialogDescription>
              Only the gene symbol is required. Fill in whatever you know and leave the rest blank.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {formErrors.length > 0 && (
              <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-xs text-destructive space-y-1">
                {formErrors.map((err, i) => <div key={i}>{err}</div>)}
              </div>
            )}

            {scope === "family" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-md border border-border bg-muted/30 p-3">
                <div className="space-y-1.5">
                  <Label htmlFor="var-relationship">Biological relationship *</Label>
                  <Select value={relationship} onValueChange={(v) => setRelationship(v as FamilyRelationship)}>
                    <SelectTrigger id="var-relationship"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {RELATIONSHIP_OPTIONS.map(r => (
                        <SelectItem key={r.value} value={r.value}>{r.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="var-rel-note">Optional note (no name needed)</Label>
                  <Input
                    id="var-rel-note"
                    value={relationshipNote}
                    onChange={(e) => setRelationshipNote(e.target.value)}
                    placeholder="e.g. older sibling, maternal side"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="var-fam-tested">How known?</Label>
                  <Select value={familyTested} onValueChange={(v) => setFamilyTested(v as FamilyTestingStatus)}>
                    <SelectTrigger id="var-fam-tested"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="tested">Sequenced / tested</SelectItem>
                      <SelectItem value="inferred">Inferred from family testing</SelectItem>
                      <SelectItem value="unknown">Unknown</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="flex items-center gap-2 pt-5">
                  <Checkbox
                    id="var-fam-symptoms"
                    checked={familySharesSymptoms}
                    onCheckedChange={(v) => setFamilySharesSymptoms(Boolean(v))}
                  />
                  <Label htmlFor="var-fam-symptoms" className="cursor-pointer font-normal text-sm">
                    Has related symptoms
                  </Label>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="var-gene">Gene symbol *</Label>
                <Input
                  id="var-gene"
                  value={gene}
                  onChange={(e) => setGene(e.target.value)}
                  placeholder="e.g. CFTR, HBB, LDLR"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="var-text">Change / variant (optional)</Label>
                <Input
                  id="var-text"
                  value={variantText}
                  onChange={(e) => setVariantText(e.target.value)}
                  placeholder="e.g. c.1234G>A (p.Arg412Gln)"
                />
              </div>
            </div>

            {/* How do we know? — multi-select, unranked */}
            <div className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
              <Label className="text-sm font-medium">How do we know? (tick all that apply)</Label>
              {/* Ren's rule, from chapter 1 of their genetics guide. It sits above the whole list, not beside
                  any one kind of test, so nobody's evidence gets singled out as the bad kind. */}
              <p className="text-sm">
                All of this counts for understanding your body. But never ever make a life-altering medical decision from a result like this alone: clinical-grade test and a real geneticist first.
              </p>
              <div className="space-y-2">
                {EVIDENCE_OPTIONS.map(opt => {
                  const checked = evidenceTypes.includes(opt.value)
                  return (
                    <div key={opt.value} className="space-y-1">
                      <div className="flex items-start gap-2">
                        <Checkbox
                          id={`ev-${opt.value}`}
                          checked={checked}
                          onCheckedChange={() => toggleEvidence(opt.value)}
                          className="mt-0.5"
                        />
                        <div>
                          <Label htmlFor={`ev-${opt.value}`} className="cursor-pointer font-normal text-sm">
                            {opt.label}
                          </Label>
                          {opt.hint && (
                            <p className="text-xs text-muted-foreground">{opt.hint}</p>
                          )}
                        </div>
                      </div>
                      {opt.value === "wgs" && checked && (
                        <div className="grid grid-cols-2 gap-2 pl-6 pt-1">
                          <div className="space-y-1">
                            <Label htmlFor="var-wgs-runs" className="text-xs">How many independent runs?</Label>
                            <Input
                              id="var-wgs-runs"
                              type="number"
                              min="1"
                              max="99"
                              value={wgsRuns}
                              onChange={(e) => setWgsRuns(e.target.value)}
                              placeholder="e.g. 5"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label htmlFor="var-wgs-depth" className="text-xs">Depth</Label>
                            <Input
                              id="var-wgs-depth"
                              value={wgsDepth}
                              onChange={(e) => setWgsDepth(e.target.value)}
                              placeholder="e.g. 30x"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
              <div className="pt-1 space-y-1">
                <Label htmlFor="var-ev-notes" className="text-xs">Evidence notes (optional)</Label>
                <Input
                  id="var-ev-notes"
                  value={evidenceNotes}
                  onChange={(e) => setEvidenceNotes(e.target.value)}
                  placeholder="e.g. 25% VAF in blood, 10% in saliva; confirmed in IGV"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="var-zygosity">Copies / Zygosity</Label>
                <Select value={zygosity} onValueChange={(v) => setZygosity(v as VariantZygosity)}>
                  <SelectTrigger id="var-zygosity"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {ZYGOSITY_OPTIONS.map(z => (
                      <SelectItem key={z.value} value={z.value}>{z.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="var-origin">Parent of origin (when known)</Label>
                <Select value={parentOfOrigin} onValueChange={(v) => setParentOfOrigin(v as ParentOfOrigin)}>
                  <SelectTrigger id="var-origin"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PARENT_ORIGIN_OPTIONS.map(p => (
                      <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="var-classification">Classification (optional)</Label>
                <Select value={classification} onValueChange={(v) => setClassification(v as VariantClassification)}>
                  <SelectTrigger id="var-classification"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CLASSIFICATION_OPTIONS.map(c => (
                      <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="var-classified-by">Whose call is it?</Label>
                <Select value={classifiedBy} onValueChange={(v) => setClassifiedBy(v as ClassificationSource)}>
                  <SelectTrigger id="var-classified-by"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {CLASSIFIED_BY_OPTIONS.map(c => (
                      <SelectItem key={c.value} value={c.value}>{c.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="var-class-date">Date classified (optional)</Label>
                <Input
                  id="var-class-date"
                  type="date"
                  value={classificationDate}
                  onChange={(e) => setClassificationDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="var-inheritance">Inheritance mode</Label>
                <Select value={inheritanceMode} onValueChange={(v) => setInheritanceMode(v as InheritanceMode)}>
                  <SelectTrigger id="var-inheritance"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {INHERITANCE_OPTIONS.map(x => (
                      <SelectItem key={x.value} value={x.value}>{x.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="var-vaf">VAF / heteroplasmy % (optional)</Label>
                <Input
                  id="var-vaf"
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={vafPct}
                  onChange={(e) => setVafPct(e.target.value)}
                  placeholder="e.g. 25"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="var-source">Where it came from (optional)</Label>
                <Input
                  id="var-source"
                  value={sourceOrPlatform}
                  onChange={(e) => setSourceOrPlatform(e.target.value)}
                  placeholder="e.g. 30x WGS, clinical panel, VCF"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Pathways / body systems (optional)</Label>
              <div className="flex flex-wrap gap-1.5">
                {COMMON_PATHWAYS.map(p => {
                  const selected = pathways.includes(p)
                  return (
                    <Button
                      key={p}
                      type="button"
                      size="sm"
                      variant={selected ? "default" : "outline"}
                      aria-pressed={selected}
                      onClick={() => togglePathway(p)}
                      className="h-7 text-xs"
                    >
                      {p}
                    </Button>
                  )
                })}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label>Associated symptoms / conditions (optional)</Label>
              <TagInput
                value={associatedSymptoms}
                onChange={setAssociatedSymptoms}
                placeholder="Add symptom or condition tag..."
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="var-notes">Notes (optional)</Label>
              <Textarea
                id="var-notes"
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Notes, re-analysis date, literature links..."
              />
            </div>

            <div className="flex gap-2 pt-2">
              <Button onClick={handleSave} className="flex-1">
                {editing ? "Save Changes" : "Save Variant"}
              </Button>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)} className="flex-1">
                Cancel
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </AppCanvas>
  )
}
