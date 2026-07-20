using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Windows.Media;
using Windows.Media.Control;
using Windows.Media.Core;
using Windows.Media.Playback;
using Windows.Storage.Streams;

namespace StudifyWindowsMediaBridge
{
    internal static class Program
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
        private static readonly object SyncRoot = new object();
        private static readonly List<Dictionary<string, object>> Commands = new List<Dictionary<string, object>>();
        private static TcpListener listener;
        private static volatile bool stopping;
        private static int commandSeq;
        private static DateTime suppressStateCommandsUntilUtc = DateTime.MinValue;
        private static MediaPlayer player;
        private static SystemMediaTransportControls smtc;
        private static TrackState currentState = new TrackState();

        [STAThread]
        private static int Main(string[] args)
        {
            string host = "127.0.0.1";
            int port = 43880;
            ParseArgs(args, ref host, ref port);

            try
            {
                InitializeMediaPlayer();

                listener = new TcpListener(IPAddress.Parse(host), port);
                listener.Start();
                Console.WriteLine("Studify Windows media SMTC bridge listening at http://" + host + ":" + port + "/");

                Console.CancelKeyPress += delegate { Stop(); };
                AppDomain.CurrentDomain.ProcessExit += delegate { Stop(); };

                Thread serverThread = new Thread(AcceptLoop);
                serverThread.IsBackground = true;
                serverThread.Start();

                while (!stopping)
                {
                    Thread.Sleep(250);
                }
                return 0;
            }
            catch (Exception error)
            {
                Console.Error.WriteLine(error.ToString());
                return 1;
            }
            finally
            {
                Stop();
            }
        }

        private static void InitializeMediaPlayer()
        {
            player = new MediaPlayer();
            player.AutoPlay = false;
            player.Volume = 0;
            player.CurrentStateChanged += OnPlayerCurrentStateChanged;
            player.CommandManager.PlayReceived += OnCommandManagerPlayReceived;
            player.CommandManager.PauseReceived += OnCommandManagerPauseReceived;
            player.CommandManager.NextReceived += OnCommandManagerNextReceived;
            player.CommandManager.PreviousReceived += OnCommandManagerPreviousReceived;
            player.MediaOpened += delegate {
                lock (SyncRoot)
                {
                    if (currentState.IsPlaying)
                    {
                        try { player.Play(); } catch {}
                        smtc.PlaybackStatus = MediaPlaybackStatus.Playing;
                    }
                    UpdateTimeline();
                }
            };
            player.MediaEnded += delegate { QueueCommand("next"); };

            smtc = player.SystemMediaTransportControls;
            smtc.IsEnabled = true;
            smtc.IsPlayEnabled = true;
            smtc.IsPauseEnabled = true;
            smtc.IsNextEnabled = true;
            smtc.IsPreviousEnabled = true;
            EnableTransportCommands();
        }

        private static void OnCommandManagerPlayReceived(MediaPlaybackCommandManager sender, MediaPlaybackCommandManagerPlayReceivedEventArgs args)
        {
            try { args.Handled = true; } catch {}
            LogMediaButtonSignal("CommandManager", "play");
            lock (SyncRoot)
            {
                currentState.IsPlaying = true;
                smtc.PlaybackStatus = MediaPlaybackStatus.Playing;
                QueueCommand("play");
                UpdateMetadata(currentState);
                UpdateTimeline();
                EnableTransportCommands();
            }
        }

        private static void OnCommandManagerPauseReceived(MediaPlaybackCommandManager sender, MediaPlaybackCommandManagerPauseReceivedEventArgs args)
        {
            try { args.Handled = true; } catch {}
            LogMediaButtonSignal("CommandManager", "pause");
            lock (SyncRoot)
            {
                currentState.IsPlaying = false;
                smtc.PlaybackStatus = MediaPlaybackStatus.Paused;
                QueueCommand("pause");
                UpdateMetadata(currentState);
                UpdateTimeline();
                EnableTransportCommands();
            }
        }

        private static void OnCommandManagerNextReceived(MediaPlaybackCommandManager sender, MediaPlaybackCommandManagerNextReceivedEventArgs args)
        {
            try { args.Handled = true; } catch {}
            LogMediaButtonSignal("CommandManager", "next");
            QueueCommand("next");
            EnableTransportCommands();
        }

        private static void OnCommandManagerPreviousReceived(MediaPlaybackCommandManager sender, MediaPlaybackCommandManagerPreviousReceivedEventArgs args)
        {
            try { args.Handled = true; } catch {}
            LogMediaButtonSignal("CommandManager", "previous");
            QueueCommand("previous");
            EnableTransportCommands();
        }

        private static void EnableTransportCommands()
        {
            if (smtc != null)
            {
                smtc.IsEnabled = true;
                smtc.IsPlayEnabled = true;
                smtc.IsPauseEnabled = true;
                smtc.IsNextEnabled = true;
                smtc.IsPreviousEnabled = true;
            }

            if (player == null || player.CommandManager == null) return;

            try { player.CommandManager.IsEnabled = true; } catch {}
            try { player.CommandManager.PlayBehavior.EnablingRule = MediaCommandEnablingRule.Always; } catch {}
            try { player.CommandManager.PauseBehavior.EnablingRule = MediaCommandEnablingRule.Always; } catch {}
            try { player.CommandManager.NextBehavior.EnablingRule = MediaCommandEnablingRule.Always; } catch {}
            try { player.CommandManager.PreviousBehavior.EnablingRule = MediaCommandEnablingRule.Always; } catch {}
        }

        private static void OnPlayerCurrentStateChanged(MediaPlayer sender, object args)
        {
            lock (SyncRoot)
            {
                if (smtc == null) return;
                switch (sender.CurrentState)
                {
                    case MediaPlayerState.Playing:
                        if (StateCommandsSuppressed())
                        {
                            smtc.PlaybackStatus = currentState.IsPlaying
                                ? MediaPlaybackStatus.Playing
                                : MediaPlaybackStatus.Paused;
                            break;
                        }
                        if (!currentState.IsPlaying) QueueCommand("play");
                        smtc.PlaybackStatus = MediaPlaybackStatus.Playing;
                        currentState.IsPlaying = true;
                        break;
                    case MediaPlayerState.Paused:
                        if (StateCommandsSuppressed())
                        {
                            smtc.PlaybackStatus = currentState.IsPlaying
                                ? MediaPlaybackStatus.Playing
                                : MediaPlaybackStatus.Paused;
                            break;
                        }
                        if (currentState.IsPlaying) QueueCommand("pause");
                        smtc.PlaybackStatus = MediaPlaybackStatus.Paused;
                        currentState.IsPlaying = false;
                        break;
                    case MediaPlayerState.Stopped:
                        smtc.PlaybackStatus = MediaPlaybackStatus.Stopped;
                        currentState.IsPlaying = false;
                        break;
                    case MediaPlayerState.Closed:
                        smtc.PlaybackStatus = MediaPlaybackStatus.Closed;
                        currentState.IsPlaying = false;
                        break;
                }
                if (currentState.Title.Length > 0 || currentState.Artist.Length > 0)
                {
                    UpdateMetadata(currentState);
                }
                UpdateTimeline();
                EnableTransportCommands();
            }
        }

        private static void OnSystemButtonPressed(SystemMediaTransportControls sender, SystemMediaTransportControlsButtonPressedEventArgs args)
        {
            string action = "";
            lock (SyncRoot)
            {
                switch (args.Button)
                {
                    case SystemMediaTransportControlsButton.Play:
                        action = "play";
                        try { player.Play(); } catch {}
                        sender.PlaybackStatus = MediaPlaybackStatus.Playing;
                        currentState.IsPlaying = true;
                        break;
                    case SystemMediaTransportControlsButton.Pause:
                        action = "pause";
                        try { player.Pause(); } catch {}
                        sender.PlaybackStatus = MediaPlaybackStatus.Paused;
                        currentState.IsPlaying = false;
                        break;
                    case SystemMediaTransportControlsButton.Next:
                        action = "next";
                        break;
                    case SystemMediaTransportControlsButton.Previous:
                        action = "previous";
                        break;
                }
                UpdateTimeline();
                EnableTransportCommands();
            }
            if (action.Length > 0)
            {
                QueueCommand(action);
            }
        }

        private static void ParseArgs(string[] args, ref string host, ref int port)
        {
            for (int index = 0; index < args.Length; index += 1)
            {
                string arg = args[index] ?? "";
                string next = index + 1 < args.Length ? args[index + 1] : "";
                if ((arg == "--host" || arg == "-HostName") && next.Length > 0)
                {
                    host = next;
                    index += 1;
                }
                else if ((arg == "--port" || arg == "-Port") && next.Length > 0)
                {
                    int parsed;
                    if (Int32.TryParse(next, out parsed)) port = parsed;
                    index += 1;
                }
            }
        }

        private static void AcceptLoop()
        {
            while (!stopping)
            {
                TcpClient client;
                try { client = listener.AcceptTcpClient(); }
                catch (SocketException) { break; }
                ThreadPool.QueueUserWorkItem(delegate { HandleClient(client); });
            }
        }

        private static void HandleClient(TcpClient client)
        {
            try
            {
                using (client)
                {
                    NetworkStream stream = client.GetStream();
                    HttpRequestData request = ReadHttpRequest(stream);
                    if (request == null || String.IsNullOrWhiteSpace(request.RequestLine))
                    {
                        WriteJson(stream, 400, Error("bad-request"));
                        return;
                    }

                    string[] requestParts = request.RequestLine.Split(' ');
                    string method = requestParts.Length > 0 ? requestParts[0] : "";
                    string target = requestParts.Length > 1 ? requestParts[1] : "/";
                    string body = request.Body;

                    if (String.Equals(method, "OPTIONS", StringComparison.OrdinalIgnoreCase))
                    {
                        WriteJson(stream, 200, new Dictionary<string, object> { { "success", true } });
                        return;
                    }

                    Uri uri = new Uri("http://127.0.0.1" + target);
                    string path = (uri.AbsolutePath ?? "").Trim('/').ToLowerInvariant();
                    if (path == "health")
                    {
                        WriteJson(stream, 200, Health());
                        return;
                    }
                    if (path == "pause-spotify")
                    {
                        WriteJson(stream, 200, PauseSpotifySessions());
                        return;
                    }
                    if (path == "state" && String.Equals(method, "GET", StringComparison.OrdinalIgnoreCase))
                    {
                        WriteJson(stream, 200, StateResponse("current-state"));
                        return;
                    }
                    if (path == "state" || path == "play")
                    {
                        WriteJson(stream, 200, ApplyState(body));
                        return;
                    }
                    if (path == "pause")
                    {
                        WriteJson(stream, 200, PauseStudify());
                        return;
                    }
                    if (path == "resume")
                    {
                        WriteJson(stream, 200, ResumeStudify());
                        return;
                    }
                    if (path == "next" || path == "previous")
                    {
                        Console.WriteLine("[Studify:WindowsMediaBridge] HTTP endpoint path=" + path);
                        QueueCommand(path);
                        WriteJson(stream, 200, new Dictionary<string, object> { { "success", true }, { "queued", path } });
                        return;
                    }
                    if (path == "command")
                    {
                        LogMediaButtonSignal("HttpCommand", String.IsNullOrWhiteSpace(body) ? "empty-body" : body.Trim());
                        WriteJson(stream, 200, QueueCommandFromBody(body));
                        return;
                    }
                    if (path == "commands")
                    {
                        WriteJson(stream, 200, CommandsSince(ReadSince(uri.Query)));
                        return;
                    }

                    WriteJson(stream, 404, Error("not-found"));
                }
            }
            catch (Exception error)
            {
                try
                {
                    using (client)
                    {
                        WriteJson(client.GetStream(), 500, Error(error.Message));
                    }
                }
                catch {}
            }
        }

        private static HttpRequestData ReadHttpRequest(NetworkStream stream)
        {
            List<byte> bytes = new List<byte>();
            byte[] one = new byte[1];
            int headerEnd = -1;
            while (headerEnd < 0)
            {
                int read = stream.Read(one, 0, 1);
                if (read <= 0) break;
                bytes.Add(one[0]);
                int count = bytes.Count;
                if (count >= 4 &&
                    bytes[count - 4] == 13 &&
                    bytes[count - 3] == 10 &&
                    bytes[count - 2] == 13 &&
                    bytes[count - 1] == 10)
                {
                    headerEnd = count;
                    break;
                }
                if (count > 65536) throw new InvalidOperationException("request-headers-too-large");
            }
            if (headerEnd < 0) return null;

            string headerText = Encoding.ASCII.GetString(bytes.ToArray(), 0, headerEnd);
            string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
            string requestLine = lines.Length > 0 ? lines[0] : "";
            int contentLength = 0;
            for (int index = 1; index < lines.Length; index += 1)
            {
                string line = lines[index] ?? "";
                int separator = line.IndexOf(':');
                if (separator <= 0) continue;
                string name = line.Substring(0, separator).Trim();
                string value = line.Substring(separator + 1).Trim();
                if (String.Equals(name, "Content-Length", StringComparison.OrdinalIgnoreCase))
                {
                    Int32.TryParse(value, out contentLength);
                }
            }

            byte[] bodyBytes = new byte[contentLength];
            int offset = 0;
            while (offset < contentLength)
            {
                int read = stream.Read(bodyBytes, offset, contentLength - offset);
                if (read <= 0) break;
                offset += read;
            }

            return new HttpRequestData {
                RequestLine = requestLine,
                Body = offset > 0 ? Encoding.UTF8.GetString(bodyBytes, 0, offset) : ""
            };
        }

        private static Dictionary<string, object> Health()
        {
            return new Dictionary<string, object> {
                { "success", true },
                { "service", "studify-windows-media-bridge" },
                { "mode", "smtc-producer" },
                { "title", currentState.Title },
                { "artist", currentState.Artist },
                { "isPlaying", currentState.IsPlaying },
                { "commandSeq", commandSeq }
            };
        }

        private static Dictionary<string, object> ApplyState(string body)
        {
            Dictionary<string, object> payload = ParseJsonObject(body);
            TrackState next = TrackState.FromPayload(payload);
            lock (SyncRoot)
            {
                bool changedSource = !String.Equals(currentState.AudioUrl, next.AudioUrl, StringComparison.OrdinalIgnoreCase);
                currentState = next;
                if (next.Mode == "online")
                {
                    try { player.Pause(); } catch {}
                    smtc.PlaybackStatus = MediaPlaybackStatus.Paused;
                    return StateResponse("online-cleared");
                }

                if (next.AudioUrl.Length > 0 && changedSource)
                {
                    player.Source = MediaSource.CreateFromUri(new Uri(next.AudioUrl));
                }

                UpdateMetadata(next);
                UpdateTimeline();
                EnableTransportCommands();

                if (next.IsPlaying)
                {
                    SuppressStateCommands(900);
                    try { player.Play(); } catch {}
                    smtc.PlaybackStatus = MediaPlaybackStatus.Playing;
                }
                else
                {
                    SuppressStateCommands(900);
                    try { player.Pause(); } catch {}
                    smtc.PlaybackStatus = MediaPlaybackStatus.Paused;
                }
                return StateResponse("state-applied");
            }
        }

        private static Dictionary<string, object> PauseStudify()
        {
            lock (SyncRoot)
            {
                SuppressStateCommands(900);
                try { player.Pause(); } catch {}
                currentState.IsPlaying = false;
                smtc.PlaybackStatus = MediaPlaybackStatus.Paused;
                UpdateTimeline();
                EnableTransportCommands();
                return StateResponse("paused");
            }
        }

        private static Dictionary<string, object> ResumeStudify()
        {
            lock (SyncRoot)
            {
                SuppressStateCommands(900);
                try { player.Play(); } catch {}
                currentState.IsPlaying = true;
                smtc.PlaybackStatus = MediaPlaybackStatus.Playing;
                UpdateTimeline();
                EnableTransportCommands();
                return StateResponse("playing");
            }
        }

        private static Dictionary<string, object> StateResponse(string reason)
        {
            return new Dictionary<string, object> {
                { "success", true },
                { "reason", reason },
                { "title", currentState.Title },
                { "artist", currentState.Artist },
                { "album", currentState.Album },
                { "audioUrl", currentState.AudioUrl },
                { "isPlaying", currentState.IsPlaying }
            };
        }

        private static void UpdateMetadata(TrackState state)
        {
            SystemMediaTransportControlsDisplayUpdater updater = smtc.DisplayUpdater;
            updater.Type = MediaPlaybackType.Music;
            updater.MusicProperties.Title = state.Title;
            updater.MusicProperties.Artist = state.Artist;
            updater.MusicProperties.AlbumTitle = state.Album;
            if (state.Artwork.Length > 0)
            {
                try { updater.Thumbnail = RandomAccessStreamReference.CreateFromUri(new Uri(state.Artwork)); } catch {}
            }
            updater.Update();
        }

        private static void UpdateTimeline()
        {
            if (smtc == null) return;
            long durationMs = Math.Max(0, currentState.DurationMs);
            long positionMs = Math.Max(0, currentState.PositionMs);
            try
            {
                if (player != null && player.PlaybackSession != null)
                {
                    positionMs = Math.Max(positionMs, (long)player.PlaybackSession.Position.TotalMilliseconds);
                    if (durationMs <= 0 && player.PlaybackSession.NaturalDuration.TotalMilliseconds > 0)
                    {
                        durationMs = (long)player.PlaybackSession.NaturalDuration.TotalMilliseconds;
                    }
                }
            }
            catch {}
            if (durationMs <= 0) return;
            if (positionMs > durationMs) positionMs = durationMs;
            SystemMediaTransportControlsTimelineProperties timeline = new SystemMediaTransportControlsTimelineProperties();
            timeline.StartTime = TimeSpan.Zero;
            timeline.MinSeekTime = TimeSpan.Zero;
            timeline.Position = TimeSpan.FromMilliseconds(positionMs);
            timeline.MaxSeekTime = TimeSpan.FromMilliseconds(durationMs);
            timeline.EndTime = TimeSpan.FromMilliseconds(durationMs);
            try { smtc.UpdateTimelineProperties(timeline); } catch {}
        }

        private static void QueueCommand(string action)
        {
            lock (SyncRoot)
            {
                commandSeq += 1;
                Commands.Add(new Dictionary<string, object> {
                    { "seq", commandSeq },
                    { "action", action },
                    { "createdAt", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds() }
                });
                if (Commands.Count > 100)
                {
                    Commands.RemoveRange(0, Commands.Count - 100);
                }
                Console.WriteLine("[Studify:WindowsMediaBridge] command.queued action=" + action + " seq=" + commandSeq);
            }
        }

        private static void LogMediaButtonSignal(string source, string detail)
        {
            try
            {
                Console.WriteLine("[Studify:WindowsMediaBridge] " + source + " " + detail + " ts=" + DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            }
            catch {}
        }

        private static void SuppressStateCommands(int milliseconds)
        {
            suppressStateCommandsUntilUtc = DateTime.UtcNow.AddMilliseconds(milliseconds);
        }

        private static bool StateCommandsSuppressed()
        {
            return DateTime.UtcNow < suppressStateCommandsUntilUtc;
        }

        private static Dictionary<string, object> CommandsSince(int since)
        {
            List<Dictionary<string, object>> results = new List<Dictionary<string, object>>();
            lock (SyncRoot)
            {
                foreach (Dictionary<string, object> command in Commands)
                {
                    int seq = Convert.ToInt32(command["seq"]);
                    if (seq > since) results.Add(command);
                }
                return new Dictionary<string, object> {
                    { "success", true },
                    { "seq", commandSeq },
                    { "commands", results }
                };
            }
        }

        private static Dictionary<string, object> QueueCommandFromBody(string body)
        {
            Dictionary<string, object> payload = ParseJsonObject(body);
            string action = "";
            object value;
            if (payload != null && payload.TryGetValue("action", out value) && value != null)
            {
                action = Convert.ToString(value).ToLowerInvariant();
            }
            if (action != "play" && action != "pause" && action != "stop" && action != "next" && action != "previous")
            {
                return Error("unsupported-command");
            }
            LogMediaButtonSignal("HttpCommandBody", action);
            QueueCommand(action);
            return new Dictionary<string, object> {
                { "success", true },
                { "queued", action },
                { "seq", commandSeq }
            };
        }

        private static int ReadSince(string query)
        {
            if (String.IsNullOrEmpty(query)) return 0;
            string[] parts = query.TrimStart('?').Split('&');
            foreach (string part in parts)
            {
                string[] pair = part.Split(new [] { '=' }, 2);
                if (pair.Length == 2 && pair[0] == "since")
                {
                    int parsed;
                    if (Int32.TryParse(Uri.UnescapeDataString(pair[1]), out parsed)) return parsed;
                }
            }
            return 0;
        }

        private static Dictionary<string, object> PauseSpotifySessions()
        {
            List<Dictionary<string, object>> sessions = new List<Dictionary<string, object>>();
            int matched = 0;
            int paused = 0;

            GlobalSystemMediaTransportControlsSessionManager manager =
                GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask().GetAwaiter().GetResult();

            foreach (GlobalSystemMediaTransportControlsSession session in manager.GetSessions())
            {
                string appId = session.SourceAppUserModelId ?? "";
                bool isSpotify = IsSpotifyAppId(appId);
                string status = "";
                try { status = session.GetPlaybackInfo().PlaybackStatus.ToString(); } catch {}

                Dictionary<string, object> entry = new Dictionary<string, object> {
                    { "sourceAppUserModelId", appId },
                    { "matched", isSpotify },
                    { "playbackStatusBefore", status }
                };
                if (isSpotify)
                {
                    matched += 1;
                    bool commandResult = session.TryPauseAsync().AsTask().GetAwaiter().GetResult();
                    if (commandResult) paused += 1;
                    entry["pauseResult"] = commandResult;
                }
                sessions.Add(entry);
            }

            return new Dictionary<string, object> {
                { "success", true },
                { "matched", matched },
                { "paused", paused },
                { "sessions", sessions }
            };
        }

        private static bool IsSpotifyAppId(string appId)
        {
            return (appId ?? "").ToLowerInvariant().IndexOf("spotify") >= 0;
        }

        private static Dictionary<string, object> ParseJsonObject(string body)
        {
            if (String.IsNullOrWhiteSpace(body)) return new Dictionary<string, object>();
            object parsed = Json.DeserializeObject(body);
            Dictionary<string, object> result = parsed as Dictionary<string, object>;
            return result ?? new Dictionary<string, object>();
        }

        private static Dictionary<string, object> Error(string error)
        {
            return new Dictionary<string, object> { { "success", false }, { "error", error } };
        }

        private static void WriteJson(Stream stream, int statusCode, object payload)
        {
            string json = Json.Serialize(payload);
            byte[] bytes = Encoding.UTF8.GetBytes(json);
            string statusText = statusCode == 200 ? "OK" : "Error";
            string headers =
                "HTTP/1.1 " + statusCode + " " + statusText + "\r\n" +
                "Content-Type: application/json; charset=utf-8\r\n" +
                "Content-Length: " + bytes.Length + "\r\n" +
                "Access-Control-Allow-Origin: *\r\n" +
                "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
                "Access-Control-Allow-Headers: content-type\r\n" +
                "Connection: close\r\n\r\n";
            byte[] headerBytes = Encoding.ASCII.GetBytes(headers);
            stream.Write(headerBytes, 0, headerBytes.Length);
            stream.Write(bytes, 0, bytes.Length);
        }

        private static void Stop()
        {
            stopping = true;
            try { if (player != null) player.Dispose(); } catch {}
            try { if (listener != null) listener.Stop(); } catch {}
        }

        private sealed class HttpRequestData
        {
            public string RequestLine = "";
            public string Body = "";
        }

        private sealed class TrackState
        {
            public string Mode = "online";
            public string Title = "";
            public string Artist = "";
            public string Album = "";
            public string Artwork = "";
            public string AudioUrl = "";
            public long DurationMs;
            public long PositionMs;
            public bool IsPlaying;

            public static TrackState FromPayload(Dictionary<string, object> payload)
            {
                return new TrackState {
                    Mode = ReadString(payload, "mode", "offline"),
                    Title = ReadString(payload, "title", ""),
                    Artist = ReadString(payload, "artist", ""),
                    Album = ReadString(payload, "album", ""),
                    Artwork = ReadString(payload, "artwork", ""),
                    AudioUrl = ReadString(payload, "audioUrl", ReadString(payload, "src", "")),
                    DurationMs = ReadLong(payload, "durationMs", 0),
                    PositionMs = ReadLong(payload, "positionMs", 0),
                    IsPlaying = ReadBool(payload, "isPlaying", false)
                };
            }

            private static string ReadString(Dictionary<string, object> payload, string key, string fallback)
            {
                object value;
                if (payload != null && payload.TryGetValue(key, out value) && value != null) return Convert.ToString(value);
                return fallback;
            }

            private static long ReadLong(Dictionary<string, object> payload, string key, long fallback)
            {
                object value;
                if (payload != null && payload.TryGetValue(key, out value) && value != null)
                {
                    try { return Convert.ToInt64(value); } catch {}
                }
                return fallback;
            }

            private static bool ReadBool(Dictionary<string, object> payload, string key, bool fallback)
            {
                object value;
                if (payload != null && payload.TryGetValue(key, out value) && value != null)
                {
                    try { return Convert.ToBoolean(value); } catch {}
                }
                return fallback;
            }
        }
    }
}
