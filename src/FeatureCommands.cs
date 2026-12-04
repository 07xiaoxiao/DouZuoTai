using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using System.Threading.Tasks;

namespace DouyinClient
{
    internal static class FeatureCommands
    {
        private static readonly Dictionary<string, object> Catalog = LoadCatalog();

        private static Dictionary<string, object> LoadCatalog()
        {
            using (var reader = new StreamReader(Assembly.GetExecutingAssembly().GetManifestResourceStream("DouyinOperations")))
                return Json.Parse(reader.ReadToEnd());
        }

        public static string LocalMedia(string operation) { return Json.Text(Json.Child(Catalog, operation), "localMedia"); }
        public static bool IsWrite(string operation) { return Json.Flag(Json.Child(Catalog, operation), "write"); }

        public static Task<object> Run(string operation, string accountId, string parameters, string localFile = null, long? deadline = null, string authDirectory = null)
        {
            string binary = OfficialCli.Find();
            if (binary == null) throw new CliFailure("WORKS_CLI");
            return RunFrom(binary, operation, accountId, parameters, localFile, deadline, authDirectory);
        }

        internal static async Task<object> RunFrom(string binary, string operation, string accountId, string parameters, string localFile, long? deadline, string authDirectory = null)
        {
            var rule = Json.Child(Catalog, operation);
            if (rule == null) throw new CliFailure("WORKS_RESPONSE");
            var fields = Validate(rule, Json.Parse(parameters));
            if (LocalMedia(operation) != null)
            {
                if (String.IsNullOrEmpty(localFile) || !File.Exists(localFile) || new FileInfo(localFile).Length == 0)
                    throw new CliFailure("WRITE_CANCELLED");
                fields["localFile"] = localFile;
            }
            if (operation == "publishVideo")
            {
                var payload = new Dictionary<string, object> { { "video_id", fields["mediaId"] }, { "text", fields["text"] },
                    { "private_status", Int32.Parse(fields["visibility"], CultureInfo.InvariantCulture) } };
                if (!String.IsNullOrEmpty(fields["coverId"])) payload["custom_cover_image_url"] = fields["coverId"];
                fields["publishPayload"] = Json.Write(payload);
            }
            var args = (IList)rule["args"];
            string command = String.Join(" ", args.Cast<string>().Select(token => Quote(Regex.Replace(token,
                @"\{([a-zA-Z]+)\}", match => fields[match.Groups[1].Value]))));
            await OfficialCli.CheckAccount(binary, accountId, authDirectory);
            if (deadline.HasValue && (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds >= deadline.Value)
                throw new CliFailure("WRITE_CANCELLED");
            bool write = Json.Flag(rule, "write");
            bool sceneChange = operation == "avatarActivate" || operation == "avatarClose";
            bool desiredScene = operation == "avatarActivate";
            if (sceneChange && await SceneOpen(binary, fields["scene"], authDirectory) == desiredScene)
                return new[] { new { title = desiredScene ? "该场景已开通" : "该场景已关闭" } };
            Dictionary<string, object> result;
            try { result = await OfficialCli.Command(binary, command + " --output json", LocalMedia(operation) == null ? 35000 : 155000, authDirectory); }
            catch (CliFailure) { throw; }
            catch (Exception) { if (write) throw new CliFailure("WRITE_UNCERTAIN"); throw; }
            if (!write) await OfficialCli.CheckAccount(binary, accountId, authDirectory);
            if (sceneChange)
            {
                bool verified;
                try { verified = await SceneOpen(binary, fields["scene"], authDirectory) == desiredScene; }
                catch (Exception) { throw new CliFailure("WRITE_UNCERTAIN"); }
                if (!verified) throw new CliFailure("WRITE_UNCERTAIN");
                return new[] { new { title = desiredScene ? "已核对：场景已开通" : "已核对：场景已关闭" } };
            }
            return Rows(rule, result, operation);
        }

        private static async Task<bool> SceneOpen(string binary, string name, string authDirectory)
        {
            var response = await OfficialCli.Command(binary, "avatar biz list --output json", authDirectory: authDirectory);
            var list = Find(response, "BizIdList") as IList;
            if (list == null) throw new CliFailure("WORKS_RESPONSE");
            return list.Cast<object>().Any(value => name == Convert.ToString(value, CultureInfo.InvariantCulture));
        }

        private static Dictionary<string, string> Validate(Dictionary<string, object> rule, Dictionary<string, object> input)
        {
            var fields = new Dictionary<string, string>();
            var expected = (IList)rule["fields"];
            if (input == null || input.Count != expected.Count) throw new CliFailure("WORKS_RESPONSE");
            foreach (var item in expected.Cast<Dictionary<string, object>>())
            {
                string id = Json.Text(item, "id");
                string value = Json.Text(input, id);
                string kind = Json.Text(item, "kind");
                if (Json.Flag(item, "optional") && String.IsNullOrEmpty(value)) { fields.Add(id, ""); continue; }
                if (String.IsNullOrWhiteSpace(value) || value.IndexOf('\0') >= 0 || value.Length > Json.Number(item, "max", 300))
                    throw new CliFailure("WORKS_RESPONSE");
                if ((kind == "id" || kind == "video") && !Regex.IsMatch(value, @"\A[0-9]{8,24}\z")) throw new CliFailure("WORKS_RESPONSE");
                if (kind == "mediaId" && !Regex.IsMatch(value, @"\A[A-Za-z0-9_.:/+%=-]{4,1024}\z")) throw new CliFailure("WORKS_RESPONSE");
                if (kind == "choice" && !Json.Child(item, "options").ContainsKey(value)) throw new CliFailure("WORKS_RESPONSE");
                fields.Add(id, value);
            }
            long now = (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalSeconds;
            fields["now"] = now.ToString(CultureInfo.InvariantCulture);
            fields["lastWeek"] = (now - 7 * 86400).ToString(CultureInfo.InvariantCulture);
            return fields;
        }

        private static string Quote(string value)
        {
            string escaped = Regex.Replace(value, "(\\\\*)\"", m => m.Groups[1].Value + m.Groups[1].Value + "\\\"");
            escaped = Regex.Replace(escaped, @"(\\+)$", "$1$1");
            return "\"" + escaped + "\"";
        }

        private static object Rows(Dictionary<string, object> rule, Dictionary<string, object> data, string operation)
        {
            if (Json.Flag(rule, "write"))
            {
                if (LocalMedia(operation) != null)
                {
                    string media = operation == "uploadVideo" ? FindText(data, "video_id") : FindText(data, "image_id");
                    if (String.IsNullOrEmpty(media)) throw new CliFailure("WRITE_UNCERTAIN");
                    return new[] { new { title = "上传成功，已取得媒体 ID", subtitle = Json.Text(rule, "label"), text = media } };
                }
                return new[] { new { title = operation == "publishVideo" ? "投稿已提交" : "抖音已受理",
                    id = FindText(data, "item_id", "aweme_id", "comment_id", "cid"), subtitle = Json.Text(rule, "label"),
                    url = FindText(data, "share_url", "link") } };
            }
            if (data == null) throw new CliFailure("WORKS_RESPONSE");
            object candidates;
            var result = new List<object>();
            if (rule.TryGetValue("list", out candidates))
            {
                bool found = false;
                foreach (string name in ((IList)candidates).Cast<string>())
                {
                    object entries = Find(data, name);
                    var list = entries as IList;
                    var indexed = operation == "workDetail" && name == "VideoInfo" ? entries as Dictionary<string, object> : null;
                    if (list == null && indexed == null) continue;
                    found = true;
                    var values = list == null ? indexed.Values : list.Cast<object>();
                    if (operation == "historySearch") values = values.SelectMany(entry =>
                    {
                        var words = Find(entry as Dictionary<string, object>, "history_words") as IList;
                        return words == null ? new[] { entry } : words.Cast<object>();
                    });
                    foreach (object entry in values.Take(20))
                    {
                        var row = ConvertRow(entry, operation, Json.Text(rule, "label"));
                        if (row != null) result.Add(row);
                    }
                    if (result.Count > 0 || !values.Any()) break;
                }
                if (found || !Json.Flag(rule, "details"))
                {
                    if (!found && !HasExplicitEmpty(data)) throw new CliFailure("WORKS_RESPONSE");
                    return result;
                }
            }
            var detail = ConvertRow(data, operation, Json.Text(rule, "label"));
            if (detail != null) result.Add(detail);
            return result;
        }

        private static bool HasExplicitEmpty(Dictionary<string, object> data)
        {
            return Json.Integer(data, "Total", "total", "total_count") == 0 ||
                (data.Count > 0 && data.Values.Any(value => value is IList && ((IList)value).Count == 0));
        }

        private static object ConvertRow(object raw, string operation, string label)
        {
            var data = raw as Dictionary<string, object>;
            if (data == null)
            {
                string text = raw as string;
                return String.IsNullOrWhiteSpace(text) || operation == "historySearch" ? null : new { title = Cut(text, 220) };
            }
            var item = Json.Child(data, "ItemInfo") ?? Json.Child(data, "item_info") ?? Json.Child(data, "aweme_info") ?? data;
            var basic = Json.Child(item, "BaseInfo") ?? Json.Child(item, "base_info") ?? Json.Child(item, "UserInfo") ?? item;
            var metrics = Json.Child(item, "StatisticsInfo") ?? Json.Child(item, "statistics_info") ?? Json.Child(item, "statistics") ?? basic;
            var share = Json.Child(item, "ShareInfo") ?? Json.Child(item, "share_info") ?? basic;
            string id = FindText(basic, "item_id", "aweme_id", "comment_id", "cid", "Id", "uid", "room_id");
            string title = FindText(basic, "ItemTitle", "title", "room_title", "nickname", "text", "content", "query", "word", "name", "Desc");
            var author = Json.Child(item, "user") ?? Json.Child(item, "author") ?? Json.Child(item, "user_info");
            string subtitle = FindText(item, "nickname", "author_name", "anchor_name", "signature") ?? FindText(author, "nickname", "name");
            string textBody = operation == "workText" ? FindText(data, "high_quality_text", "text", "content")
                : FindText(basic, "high_quality_text", "profile", "desc", "signature", "description");
            if (operation == "historySearch" && title == null && FindText(data, "encrypted_query") != null)
            { title = "搜索词未公开"; subtitle = "抖音仅返回了加密搜索词"; }
            string ts = FindText(basic, "create_time", "timestamp", "publish_time", "time", "search_time");
            long parsed;
            long? when = Int64.TryParse(ts, out parsed) && parsed >= 1000000000L && parsed < 253402300800000L
                ? (long?)(parsed < 100000000000L ? parsed * 1000 : parsed) : null;
            var facts = new List<Dictionary<string, string>>();
            AddFact(facts, "点赞", FindText(metrics, "DiggCountI64", "DiggCount", "digg_count"));
            AddFact(facts, "评论", FindText(metrics, "CommentCountI64", "CommentCount", "comment_count"));
            AddFact(facts, "分享", FindText(metrics, "ShareCountI64", "ShareCount", "share_count"));
            AddFact(facts, "收藏", FindText(metrics, "collect_count", "CollectCount"));
            AddFact(facts, "粉丝", FindText(basic, "FollowerCount", "follower_count"));
            AddFact(facts, "关注", FindText(basic, "FollowingCount", "following_count"));
            AddFact(facts, "作品数", FindText(basic, "AwemeCount", "aweme_count"));
            AddFact(facts, "状态", FindText(basic, "status", "publish_status", "deploy_status"));
            if (operation == "avatarScenes")
            {
                var scenes = Find(data, "BizIdList") as IList;
                if (scenes != null) AddFact(facts, "已开通场景", scenes.Count == 0 ? "0" : String.Join("、", scenes.Cast<object>().Select(v => v as string).Where(v => v != null)));
            }
            if (operation == "avatarVoices")
            {
                var voices = Find(data, "voice_list", "VoiceList", "voices") as IList;
                if (voices != null) AddFact(facts, "音色数量", voices.Count.ToString(CultureInfo.InvariantCulture));
            }
            if (title == null && textBody == null && id == null && facts.Count == 0 && when == null) return null;
            return new { id = Cut(id, 128), title = Cut(title ?? label, 220), subtitle = Cut(subtitle, 220),
                text = Cut(textBody, operation == "workText" ? 12000 : 2200), url = Cut(FindText(share, "ShareUrl", "share_url", "link"), 1000),
                time = when, facts = facts };
        }

        private static void AddFact(List<Dictionary<string, string>> facts, string label, string value)
        {
            if (!String.IsNullOrWhiteSpace(value)) facts.Add(new Dictionary<string, string> { { "label", label }, { "value", Cut(value, 220) } });
        }

        private static string Cut(string value, int length)
        {
            if (String.IsNullOrWhiteSpace(value)) return null;
            return value.Trim().Length <= length ? value.Trim() : value.Trim().Substring(0, length);
        }

        private static string FindText(Dictionary<string, object> data, params string[] names)
        {
            foreach (string name in names)
            {
                object value = Find(data, name);
                if (value is string && !String.IsNullOrWhiteSpace((string)value)) return (string)value;
                if (value is int || value is long || value is decimal) return Convert.ToString(value, CultureInfo.InvariantCulture);
            }
            return null;
        }

        private static object Find(Dictionary<string, object> data, params string[] names)
        {
            if (data == null) return null;
            foreach (string name in names)
            {
                string desired = name.Replace("_", "");
                foreach (var entry in data)
                    if (String.Equals(entry.Key.Replace("_", ""), desired, StringComparison.OrdinalIgnoreCase)) return entry.Value;
            }
            return null;
        }
    }
}
