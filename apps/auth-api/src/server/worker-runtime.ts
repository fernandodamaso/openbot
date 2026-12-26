import { env, waitUntil } from "cloudflare:workers";
import { installBillingCopyNotice } from "./billing-copy";
import { setD1SplitDefer } from "./d1-split-mode";
import { setSigninD1Defer } from "./signin-d1";
import { requireWorkerBindings } from "./types";

setD1SplitDefer(waitUntil);
setSigninD1Defer(waitUntil);
installBillingCopyNotice(() => requireWorkerBindings(env), waitUntil);
