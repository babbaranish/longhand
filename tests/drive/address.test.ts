import { describe, expect, it } from "vitest";
import { answerUrl, folderIdFrom, scriptUrlFrom, uploadUrl } from "@/server/drive/address";

const ID = "1AbC-dEf_GhIjKlMnOp";

describe("the folder link", () => {
  it.each([
    ID,
    `  ${ID}\n`,
    `https://drive.google.com/drive/folders/${ID}`,
    `https://drive.google.com/drive/folders/${ID}?usp=sharing&resourcekey=0-abc`,
    `https://drive.google.com/drive/u/2/folders/${ID}`,
    `https://drive.google.com/drive/mobile/folders/${ID}/`,
    `https://drive.google.com/open?id=${ID}`,
    `https://drive.google.com/folderview?id=${ID}&usp=sharing`,
    `drive.google.com/drive/folders/${ID}`,
  ])("reads %s", (link) => expect(folderIdFrom(link)).toBe(ID));

  it.each([
    "",
    "my folder",
    "https://drive.google.com/drive/my-drive",
    `https://drive.google.com/file/d/${ID}/view`,
    `https://drive.google.com.evil.example/drive/folders/${ID}`,
    `https://evil.example/drive/folders/${ID}`,
    `https://drive.google.com/drive/folders/${ID}";alert(1)//`,
    `https://drive.google.com/open?id=${ID}'`,
  ])("refuses %s", (link) => expect(() => folderIdFrom(link)).toThrow("not a link to a Google Drive folder"));
});

describe("the script's address", () => {
  it("is built again from its parts", () => {
    const own = `https://script.google.com/macros/s/${ID}/exec`;
    for (const pasted of [own, `${own}?secret=x#y`, `http://script.google.com/macros/s/${ID}/exec`, ` https://script.google.com/macros/u/1/s/${ID}/exec/ `, `https://user:pass@script.google.com:8443/macros/s/${ID}/exec`]) {
      expect(scriptUrlFrom(pasted)).toBe(own);
    }
    expect(scriptUrlFrom(`https://script.google.com/a/macros/Example.COM/s/${ID}/exec`)).toBe(
      `https://script.google.com/a/macros/example.com/s/${ID}/exec`,
    );
  });

  it.each([
    "http://127.0.0.1:5432/",
    `https://evil.example/macros/s/${ID}/exec`,
    `https://script.google.com.evil.example/macros/s/${ID}/exec`,
    `https://script.google.com@evil.example/macros/s/${ID}/exec`,
    `https://script.google.com/macros/s/${ID}/exec/../../../x`,
    `https://script.google.com/a/macros/../s/${ID}/exec`,
    "https://script.google.com/home/projects/abc/edit",
    "file:///etc/passwd",
  ])("refuses %s", (link) => expect(() => scriptUrlFrom(link)).toThrow("/exec"));

  it("explains the test address", () => {
    expect(() => scriptUrlFrom(`https://script.google.com/macros/s/${ID}/dev`)).toThrow("test address");
  });
});

it("follows Google only to the two exact places", () => {
  expect(answerUrl("https://script.googleusercontent.com/macros/echo?x=1")?.host).toBe("script.googleusercontent.com");
  expect(uploadUrl("https://www.googleapis.com/upload/drive/v3/files?upload_id=1")).not.toBeNull();
  for (const bad of [
    null, "", "/relative", "http://script.googleusercontent.com/x", "https://script.googleusercontent.com:444/x",
    "https://a@script.googleusercontent.com/x", "https://script.googleusercontent.com.evil.example/", "https://accounts.google.com/",
  ]) expect(answerUrl(bad)).toBeNull();
  for (const bad of [
    "https://www.googleapis.com/drive/v3/files", "https://www.googleapis.com/upload/drive/v3/files/../../x",
    "http://www.googleapis.com/upload/drive/v3/files", "https://evil.example/upload/drive/v3/files",
  ]) expect(uploadUrl(bad)).toBeNull();
});
