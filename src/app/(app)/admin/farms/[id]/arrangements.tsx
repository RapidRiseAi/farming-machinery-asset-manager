import { must } from "@/lib/supabase/must";
import { createClient } from "@/lib/supabase/server";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { DialogActions, DialogForm } from "@/components/ui/dialog-form";
import { Fact, FactList } from "@/components/ui/facts";
import { SelectField } from "@/components/ui/field";
import { InfoTip } from "@/components/ui/info-tip";
import { SubmitButton } from "@/components/ui/submit-button";
import { setBilledThrough } from "./arrangement-actions";
import { AdminServices } from "./services";

/**
 * How this business is billed, when it is not the standard way: through a main site, or on a
 * Done-For-You agreement (services.tsx). Internal and English-only, like the RR console.
 */
export async function BillingArrangements({ farmId }: { farmId: string }) {
  const supabase = await createClient();
  const farm = must(
    await supabase.from("farms").select("id, billed_through").eq("id", farmId).maybeSingle(),
    "admin-arrangements:farm",
  ) as { id: string; billed_through: string | null } | null;
  const others = (must(
    await supabase.from("farms").select("id, name").neq("id", farmId).is("billed_through", null).is("deleted_at", null).order("name").limit(1000),
    "admin-arrangements:others",
  ) ?? []) as { id: string; name: string }[];
  const through = farm?.billed_through ? (others.find((o) => o.id === farm.billed_through)?.name ?? "Another site") : null;

  return (
    <>
      <Card>
        <CardHeader
          action={
            <DialogForm
              trigger="Change"
              triggerVariant="secondary"
              triggerSize="sm"
              title="One bill for several sites"
              description="The main site's spaces then cover this site's vehicles too, and this site opens and pauses with it. This site must not have a subscription of its own."
              closeLabel="Close"
              size="md"
            >
              <form action={setBilledThrough}>
                <input type="hidden" name="farm_id" value={farmId} />
                <SelectField name="billed_through" id="ba_parent" label="Billed through" defaultValue={farm?.billed_through ?? ""}>
                  <option value="">Its own bill</option>
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                </SelectField>
                <DialogActions cancelLabel="Cancel"><SubmitButton>Save</SubmitButton></DialogActions>
              </form>
            </DialogForm>
          }
        >
          <div className="flex items-center gap-1">
            <CardTitle>One bill for several sites</CardTitle>
            <InfoTip>A business with several sites can pay for all of them on its main site&apos;s bill.</InfoTip>
          </div>
        </CardHeader>
        <FactList>
          <Fact label="Billed through" value={through ?? "Its own bill"} muted={!through} wide />
        </FactList>
      </Card>

      <AdminServices farmId={farmId} />
    </>
  );
}
