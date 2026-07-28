[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'

Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

namespace Studify
{
    public sealed class CredentialRecord
    {
        public string UserName { get; set; }
        public string Password { get; set; }
    }

    public static class CredentialManager
    {
        private const uint CredentialTypeGeneric = 1;
        private const uint CredentialPersistLocalMachine = 2;
        private const int ErrorNotFound = 1168;

        [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
        private struct NativeCredential
        {
            public uint Flags;
            public uint Type;
            public string TargetName;
            public string Comment;
            public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
            public uint CredentialBlobSize;
            public IntPtr CredentialBlob;
            public uint Persist;
            public uint AttributeCount;
            public IntPtr Attributes;
            public string TargetAlias;
            public string UserName;
        }

        [DllImport("advapi32.dll", EntryPoint = "CredReadW", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CredRead(string target, uint type, uint flags, out IntPtr credential);

        [DllImport("advapi32.dll", EntryPoint = "CredWriteW", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CredWrite([In] ref NativeCredential credential, uint flags);

        [DllImport("advapi32.dll", EntryPoint = "CredDeleteW", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CredDelete(string target, uint type, uint flags);

        [DllImport("advapi32.dll", SetLastError = false)]
        private static extern void CredFree(IntPtr credential);

        public static CredentialRecord Read(string target)
        {
            IntPtr pointer;
            if (!CredRead(target, CredentialTypeGeneric, 0, out pointer))
            {
                int error = Marshal.GetLastWin32Error();
                if (error == ErrorNotFound)
                {
                    return null;
                }
                throw new Win32Exception(error, "Windows Credential Manager read failed.");
            }

            byte[] secret = null;
            try
            {
                NativeCredential credential = Marshal.PtrToStructure<NativeCredential>(pointer);
                secret = new byte[credential.CredentialBlobSize];
                if (secret.Length > 0)
                {
                    Marshal.Copy(credential.CredentialBlob, secret, 0, secret.Length);
                }
                return new CredentialRecord
                {
                    UserName = credential.UserName ?? String.Empty,
                    Password = Encoding.UTF8.GetString(secret)
                };
            }
            finally
            {
                if (secret != null)
                {
                    Array.Clear(secret, 0, secret.Length);
                }
                CredFree(pointer);
            }
        }

        public static bool Exists(string target)
        {
            IntPtr pointer;
            if (!CredRead(target, CredentialTypeGeneric, 0, out pointer))
            {
                int error = Marshal.GetLastWin32Error();
                if (error == ErrorNotFound)
                {
                    return false;
                }
                throw new Win32Exception(error, "Windows Credential Manager status check failed.");
            }
            CredFree(pointer);
            return true;
        }

        public static void Write(string target, string userName, string password)
        {
            byte[] secret = Encoding.UTF8.GetBytes(password ?? String.Empty);
            IntPtr blob = IntPtr.Zero;
            try
            {
                if (secret.Length > 0)
                {
                    blob = Marshal.AllocCoTaskMem(secret.Length);
                    Marshal.Copy(secret, 0, blob, secret.Length);
                }

                NativeCredential credential = new NativeCredential
                {
                    Type = CredentialTypeGeneric,
                    TargetName = target,
                    CredentialBlobSize = (uint)secret.Length,
                    CredentialBlob = blob,
                    Persist = CredentialPersistLocalMachine,
                    UserName = userName
                };
                if (!CredWrite(ref credential, 0))
                {
                    int error = Marshal.GetLastWin32Error();
                    throw new Win32Exception(error, "Windows Credential Manager write failed with code " + error + ".");
                }
            }
            finally
            {
                if (blob != IntPtr.Zero)
                {
                    for (int index = 0; index < secret.Length; index++)
                    {
                        Marshal.WriteByte(blob, index, 0);
                    }
                    Marshal.FreeCoTaskMem(blob);
                }
                Array.Clear(secret, 0, secret.Length);
            }
        }

        public static bool Delete(string target)
        {
            if (CredDelete(target, CredentialTypeGeneric, 0))
            {
                return true;
            }
            int error = Marshal.GetLastWin32Error();
            if (error == ErrorNotFound)
            {
                return false;
            }
            throw new Win32Exception(error, "Windows Credential Manager delete failed.");
        }
    }
}
'@

function Write-JsonResult {
    param([Parameter(Mandatory = $true)] [hashtable] $Value)
    [Console]::Out.WriteLine(($Value | ConvertTo-Json -Compress -Depth 4))
}

try {
    $raw = [Console]::In.ReadToEnd()
    if ([string]::IsNullOrWhiteSpace($raw)) {
        throw 'Credential helper requires a JSON request on stdin.'
    }
    $request = $raw | ConvertFrom-Json
    $action = [string]$request.action
    $target = [string]$request.target
    if ($target -notmatch '^Studify/Soulseek/[A-Za-z0-9._-]{1,80}$') {
        throw 'Credential target must be a profile-scoped Studify/Soulseek target.'
    }

    switch ($action) {
        'status' {
            Write-JsonResult @{ ok = $true; found = [Studify.CredentialManager]::Exists($target) }
        }
        'read' {
            $record = [Studify.CredentialManager]::Read($target)
            if ($null -eq $record) {
                Write-JsonResult @{ ok = $true; found = $false }
            } else {
                Write-JsonResult @{
                    ok = $true
                    found = $true
                    username = [string]$record.UserName
                    password = [string]$record.Password
                }
            }
        }
        'write' {
            $username = [string]$request.username
            $password = [string]$request.password
            if ([string]::IsNullOrWhiteSpace($username) -or [string]::IsNullOrEmpty($password)) {
                throw 'Credential write requires non-empty username and password fields.'
            }
            [Studify.CredentialManager]::Write($target, $username, $password)
            Write-JsonResult @{ ok = $true; stored = $true }
        }
        'delete' {
            Write-JsonResult @{ ok = $true; deleted = [Studify.CredentialManager]::Delete($target) }
        }
        default {
            throw 'Credential helper action must be status, read, write, or delete.'
        }
    }
} catch {
    [Console]::Error.WriteLine([string]$_.Exception.Message)
    exit 1
}
