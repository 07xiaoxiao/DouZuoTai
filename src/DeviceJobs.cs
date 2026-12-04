using System;
using System.Threading.Tasks;

namespace DouyinClient
{
    internal static class DeviceJobs
    {
        public static async Task<bool> Poll(ClientState state, Func<string, string> chooseMedia, Func<string, string> resolveAuthorization = null)
        {
            var job = await Backend.ClaimWorks(state, resolveAuthorization != null);
            if (job == null) return false;
            string id = Json.Text(job, "id");
            string accountId = Json.Text(job, "accountId");
            if (String.IsNullOrEmpty(id) || String.IsNullOrEmpty(accountId)) return false;
            string operation = Json.Text(job, "operation") ?? "works";
            bool feature = operation != "works";
            object result = null;
            string failure = null;
            string logId = null;
            try
            {
                string authDirectory = resolveAuthorization == null ? null : resolveAuthorization(accountId);
                string kind = feature ? FeatureCommands.LocalMedia(operation) : null;
                string file = kind == null ? null : chooseMedia(kind);
                if (feature && FeatureCommands.IsWrite(operation) && (kind == null || file != null)) await Backend.ConfirmJob(state, id);
                result = feature ? await FeatureCommands.Run(operation, accountId, Json.Text(job, "parameters"), file, Json.Integer(job, "deadline"), authDirectory)
                    : await OfficialCli.ReadWorks(accountId, authDirectory);
            }
            catch (CliFailure error)
            {
                switch (error.Code)
                {
                    case "AUTH_REQUIRED": failure = "auth"; break;
                    case "WORKS_ACCOUNT": failure = "account"; break;
                    case "WORKS_API": failure = "api"; break;
                    case "WORKS_RESPONSE": failure = "response"; break;
                    case "WRITE_UNCERTAIN": failure = "uncertain"; break;
                    case "WRITE_CANCELLED": failure = "cancelled"; break;
                    default: failure = "cli"; break;
                }
                logId = error.LogId;
            }
            catch (BackendFailure) { failure = "cancelled"; }
            catch (TimeoutException) { failure = "timeout"; }
            catch (Exception) { failure = "cli"; }
            await Backend.CompleteWorks(state, id, result, failure, logId, feature);
            return failure == "auth" || failure == "account";
        }
    }
}
